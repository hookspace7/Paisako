from contextlib import contextmanager

import pytest

from test_follower_copy import db
from app.services import user_service


@pytest.fixture
def setup(db, monkeypatch):
    @contextmanager
    def database():
        try:
            yield db
        except Exception:
            db.rollback()
            raise
    monkeypatch.setattr(user_service, "get_db", database)
    return db


def test_profile_and_preferences_are_persisted(setup):
    profile = user_service.update_account_profile(
        "follower", full_name="Subscriber Name", country="IN", timezone_name="Asia/Kolkata"
    )
    assert profile["display_name"] == "Subscriber Name"
    values = {
        "default_allocation_pct": 30,
        "max_daily_loss": 750,
        "auto_pause_drawdown_pct": 12,
        "slippage_tolerance_pct": 0.4,
        "notify_trade_executions": True,
        "notify_price_alerts": False,
        "notify_copy_updates": True,
        "notify_marketing": False,
    }
    saved = user_service.update_account_preferences("follower", values)
    assert saved["default_allocation_pct"] == 30
    assert saved["notify_price_alerts"] is False
    account = user_service.account_settings("follower")
    assert account["profile"]["country"] == "IN"
    assert account["preferences"]["max_daily_loss"] == 750


def test_broker_disconnect_removes_credentials_but_retains_trade_history(setup):
    user_service.mark_broker_linked("follower", "KITE", "abcd...wxyz", credentials={"access_token": "secret-token"})
    assert user_service.load_kite_credentials("follower")["access_token"] == "secret-token"
    setup.execute("""INSERT INTO broker_trade_records
        (id, user_id, broker, broker_trade_id, symbol, side) VALUES
        ('history', 'follower', 'kite', 'fill-1', 'NIFTY', 'BUY')""")
    setup.commit()
    assert user_service.disconnect_broker("follower", "ZERODHA") is True
    assert user_service.load_kite_credentials("follower") is None
    linked = setup.execute("SELECT status, credentials_blob FROM linked_brokers WHERE user_id = 'follower' AND broker = 'KITE'").fetchone()
    assert linked["status"] == "DISCONNECTED"
    assert linked["credentials_blob"] is None
    assert setup.execute("SELECT COUNT(*) AS n FROM broker_trade_records WHERE user_id = 'follower'").fetchone()["n"] == 1


def test_signup_creates_separate_accounts_and_defaults_to_automated(setup):
    host = user_service.create_user(email=' Host@Example.test ', password='test-pass-123', full_name='Host', role='host')
    subscriber = user_service.create_user(email='subscriber@example.test', password='other-pass-123', full_name='Subscriber', role='subscriber')
    assert host['user_id'] != subscriber['user_id']
    assert host['trading_mode'] == 'MANUAL'
    assert subscriber['trading_mode'] == 'AUTOMATED'
    assert host['role'] == 'host' and subscriber['role'] == 'subscriber'
    assert not host['broker_linked'] and not subscriber['broker_linked']
    assert user_service.authenticate_user(email='HOST@example.test', password='test-pass-123')['user_id'] == host['user_id']
    with pytest.raises(ValueError):
        user_service.authenticate_user(email='host@example.test', password='other-pass-123')
    with pytest.raises(ValueError):
        user_service.create_user(email='host@example.test', password='test-pass-123', full_name='Duplicate', role='subscriber')


def test_mode_switch_persists_and_cannot_hide_open_copies(setup):
    from test_follower_copy import signal
    from app.services import follower_copy_service as service
    assert user_service.update_trading_mode('follower', 'MANUAL')['trading_mode'] == 'MANUAL'
    assert signal(setup)[1] is None
    user_service.update_trading_mode('follower', 'COPY')
    setup.execute("UPDATE follow_relationships SET copy_enabled = TRUE")
    setup.commit()
    _, event = signal(setup, 'copy-after-switch')
    assert event is not None, (dict(setup.execute("SELECT updated_at, copy_enabled FROM follow_relationships").fetchone()), dict(setup.execute("SELECT raw_payload FROM host_trade_events WHERE broker_order_id = 'copy-after-switch'").fetchone()))
    assert service.execute_signal('follower', event['id'])['status'] == 'PAPER_EXECUTED'
    with pytest.raises(ValueError, match='Close copied positions'):
        user_service.update_trading_mode('follower', 'AUTOMATED')
    service.subscriber_close_copy('follower', event['id'])
    assert user_service.update_trading_mode('follower', 'AUTOMATED')['trading_mode'] == 'AUTOMATED'


def test_same_broker_cannot_be_shared_between_host_and_subscriber(setup):
    credentials = {'api_key': 'test-key', 'api_secret': 'test-secret', 'base_url': 'https://testnet-api.delta.exchange', 'broker_user_id': 'account-1'}
    user_service.mark_broker_linked('host', 'DELTA_EXCHANGE', credentials=credentials)
    with pytest.raises(ValueError, match='already linked'):
        user_service.mark_broker_linked('follower', 'DELTA_EXCHANGE', credentials=credentials)
    with pytest.raises(ValueError, match='already linked'):
        user_service.mark_broker_linked('follower', 'DELTA_EXCHANGE', credentials={**credentials, 'api_key': 'another-key'})
    assert user_service.load_delta_credentials('follower') is None


def test_disconnecting_broker_invalidates_other_cached_sessions(setup):
    from fastapi import Response
    from starlette.requests import Request
    from app.auth import session
    credentials = {'api_key': 'test-key', 'api_secret': 'test-secret', 'base_url': 'https://testnet-api.delta.exchange'}
    user_service.mark_broker_linked('follower', 'DELTA_EXCHANGE', credentials=credentials)
    response = Response()
    session.set_delta_session(response, **credentials, extra={'app_user_id': 'follower'})
    cookie = response.headers['set-cookie'].split(';')[0]
    request = Request({'type': 'http', 'headers': [(b'cookie', cookie.encode())]})
    assert session.get_session_payload(request)['api_key'] == 'test-key'
    user_service.disconnect_broker('follower', 'DELTA_EXCHANGE')
    payload = session.get_session_payload(request)
    assert payload['app_user_id'] == 'follower'
    assert 'broker' not in payload and 'api_secret' not in payload


@pytest.mark.parametrize('mode,connected,allowed', [('AUTOMATED', True, True), ('MANUAL', True, False), ('COPY', True, False), ('AUTOMATED', False, False)])
def test_existing_price_stream_stops_auto_execution_after_mode_or_broker_change(monkeypatch, mode, connected, allowed):
    from types import SimpleNamespace
    from app.auth import session
    from app.services.strategy_ws import automatic_execution_allowed
    monkeypatch.setattr(session, 'get_session_payload', lambda _: {'app_user_id': 'follower', 'broker': 'delta' if connected else None})
    monkeypatch.setattr(session, 'get_session', lambda _: 'current-broker')
    monkeypatch.setattr(user_service, 'get_user_by_id', lambda _: {'trading_mode': mode})
    ws = SimpleNamespace(scope={'type': 'websocket', 'headers': []})
    assert automatic_execution_allowed(ws, 'current-broker') is allowed
    assert automatic_execution_allowed(ws, 'old-broker') is False


def test_host_cannot_enable_subscriber_trading_modes(setup):
    for mode in ('AUTOMATED', 'COPY'):
        with pytest.raises(ValueError, match='Hosts trade manually'):
            user_service.update_trading_mode('host', mode)


def test_host_price_stream_never_auto_executes(monkeypatch):
    from types import SimpleNamespace
    from app.auth import session
    from app.services.strategy_ws import automatic_execution_allowed
    monkeypatch.setattr(session, 'get_session_payload', lambda _: {'app_user_id': 'host', 'broker': 'delta'})
    monkeypatch.setattr(session, 'get_session', lambda _: 'current-broker')
    monkeypatch.setattr(user_service, 'get_user_by_id', lambda _: {'role': 'host', 'trading_mode': 'AUTOMATED'})
    assert automatic_execution_allowed(SimpleNamespace(scope={'type': 'websocket', 'headers': []}), 'current-broker') is False
