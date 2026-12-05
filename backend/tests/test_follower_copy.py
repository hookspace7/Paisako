"""Execution tests use an isolated PostgreSQL schema and mocked brokers only."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest

from app.db.database import PgConnection, _connect
from app.db.schema import MIGRATIONS
from app.services import follower_copy_service as service
from app.services import copy_trading_service as pipeline


@pytest.fixture
def db(monkeypatch):
    raw = _connect()
    schema = "test_copy_" + uuid4().hex
    conn = PgConnection(raw)
    conn.execute(f'CREATE SCHEMA "{schema}"')
    conn.execute(f'SET search_path TO "{schema}"')
    for sql in MIGRATIONS.values():
        conn.executescript(sql)
    conn.commit()

    @contextmanager
    def database():
        try:
            yield conn
        except Exception:
            conn.rollback()
            raise

    monkeypatch.setattr(service, "MONITOR_LOCK_ID", int(uuid4().hex[:7], 16))
    monkeypatch.setattr(service, "get_db", database)
    monkeypatch.setattr(pipeline, "get_db", database)
    monkeypatch.setattr(pipeline, "_ensure_env_host", lambda: None)
    monkeypatch.setattr(service, "load_delta_credentials", lambda _: None)
    from app.services import copy_pricing
    monkeypatch.setattr(copy_pricing, "prepare_copy_quote", lambda *a, **k: {
        "price": 100, "contract_value": .001, "currency": "USD", "tick_size": .05,
    })
    for user_id in ("host", "follower", "other"):
        conn.execute("INSERT INTO app_users (id, email, interest, role) VALUES (?, ?, 'COPY_TRADING', ?)", (user_id, user_id + '@test.local', 'host' if user_id == 'host' else 'subscriber'))
    conn.execute("UPDATE app_users SET trading_mode = 'COPY'")
    conn.execute("""INSERT INTO follow_relationships (id, follower_user_id, host_user_id, copy_mode, updated_at)
        VALUES ('relationship', 'follower', 'host', 'MANUAL', ?)""", ((datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(),))
    conn.commit()
    try:
        yield conn
    finally:
        conn.rollback()
        conn.execute('SET search_path TO public')
        conn.execute(f'DROP SCHEMA "{schema}" CASCADE')
        conn.commit()
        conn.close()


def signal(db, name="fill-1", **overrides):
    trade = dict(trade_id=name, tradingsymbol="BTCUSD", transaction_type="BUY", quantity=2,
                 average_price=100, created_at=datetime.now(timezone.utc).isoformat())
    trade.update(overrides)
    result = pipeline.sync_host_trades([trade], host_user_id="host", capture_snapshot=False)
    row = db.execute("SELECT * FROM copy_execution_events ORDER BY created_at DESC, id").fetchall()
    return result, next((item for item in row if item["host_trade_event_id"] == db.execute("SELECT id FROM host_trade_events WHERE broker_order_id = ?", (name,)).fetchone()["id"]), None)


def test_manual_requires_approval_is_idempotent_and_owned(db):
    result, event = signal(db)
    assert result["copyOrdersPrepared"] == 1
    assert event["status"] == "AWAITING_APPROVAL"
    with pytest.raises(ValueError):
        service.execute_signal("other", event["id"])
    assert service.execute_signal("follower", event["id"], automatic=True)["status"] == "AWAITING_APPROVAL"
    assert service.execute_signal("follower", event["id"])["status"] == "PAPER_EXECUTED"
    assert service.execute_signal("follower", event["id"])["status"] == "PAPER_EXECUTED"
    assert signal(db)[0]["copyOrdersPrepared"] == 0
    assert db.execute("SELECT COUNT(*) AS count FROM copy_execution_events").fetchone()["count"] == 1


def test_auto_is_queued_then_executes_and_honors_daily_limit(db):
    db.execute("UPDATE follow_relationships SET copy_mode = 'AUTO', max_daily_orders = 1")
    db.commit()
    _, first = signal(db)
    assert first["status"] == "QUEUED"
    assert service.execute_signal("follower", first["id"], automatic=True)["status"] == "PAPER_EXECUTED"
    _, second = signal(db, "fill-2")
    assert service.execute_signal("follower", second["id"], automatic=True)["status"] == "SKIPPED"


def test_pause_expiry_and_old_fills_do_not_execute(db):
    assert signal(db, "old", created_at=(datetime.now(timezone.utc) - timedelta(days=1)).isoformat())[1] is None
    assert signal(db, "undated", created_at=None)[1] is None
    db.execute("DELETE FROM host_trade_events")
    db.commit()
    assert signal(db, "exit", reduce_only=True)[1] is None
    _, event = signal(db)
    db.execute("UPDATE copy_execution_events SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute'")
    db.commit()
    assert service.execute_signal("follower", event["id"])["status"] == "SKIPPED"
    _, next_event = signal(db, "next")
    service.pause_all("follower")
    assert service.execute_signal("follower", next_event["id"])["status"] == "SKIPPED"
    assert signal(db, "paused")[1] is None


def test_settings_invalidate_pending_and_live_requires_own_broker(db):
    from app.routers.follower import CopySettings
    _, event = signal(db)
    values = CopySettings(copy_mode="AUTO").model_dump()
    service.update_settings("follower", "host", values)
    assert service.execute_signal("follower", event["id"])["status"] == "SKIPPED"
    with pytest.raises(ValueError):
        service.update_settings("other", "host", values)
    with pytest.raises(ValueError):
        service.update_settings("follower", "host", {**values, "execution_mode": "LIVE"})


def test_live_submission_uses_follower_credentials_and_never_retries_unknown(db, monkeypatch):
    from app.services import instrument_service, order_flow
    db.execute("UPDATE follow_relationships SET execution_mode = 'LIVE'")
    db.commit()
    _, event = signal(db)
    calls = []
    class Broker:
        VALIDITY_IOC = 'ioc'
        def positions(self):
            return {'net': []}
    def credentials(user_id):
        assert user_id == 'follower'
        return {'owner': 'follower'}
    def place(*args, **kwargs):
        calls.append(kwargs)
        assert kwargs['order_type'] == 'LIMIT'
        assert kwargs['validity'] == 'ioc'
        assert kwargs['price'] == 100.5
        raise RuntimeError('Simulated network timeout after submission')
    monkeypatch.setattr(service, 'load_delta_credentials', credentials)
    monkeypatch.setattr(service, 'create_broker_client', lambda *a, **k: Broker())
    monkeypatch.setattr(instrument_service, 'get_instrument_info', lambda *a: {'tick_size': 0.05})
    monkeypatch.setattr(order_flow, 'place_order_with_risk', place)
    assert service.execute_signal('follower', event['id'])['status'] == 'UNKNOWN'
    assert service.execute_signal('follower', event['id'])['status'] == 'UNKNOWN'
    assert len(calls) == 1


def test_tick_rounding_does_not_exceed_slippage_bound():
    assert service.bounded_price(100, 0.53, 'BUY', 0.1) == 100.5
    assert service.bounded_price(100, 0.53, 'SELL', 0.1) == 99.5
    with pytest.raises(ValueError):
        service.bounded_price(100, 0.5, 'BUY', 0)


def test_auto_live_submission_and_fill_reconciliation(db, monkeypatch):
    from app.services import instrument_service, order_flow
    db.execute("UPDATE follow_relationships SET execution_mode = 'LIVE', copy_mode = 'AUTO'")
    db.commit()
    _, event = signal(db)
    class Broker:
        VALIDITY_IOC = 'ioc'
        def positions(self):
            return {'net': []}
        def order_history(self, order_id):
            assert order_id == 'test-order'
            return [{'filled_quantity': 1, 'status': 'CLOSED', 'average_price': 100}]
    monkeypatch.setattr(service, 'load_delta_credentials', lambda _: {'test': True})
    monkeypatch.setattr(service, 'create_broker_client', lambda *a, **k: Broker())
    monkeypatch.setattr(instrument_service, 'get_instrument_info', lambda *a: {'tick_size': 0.05})
    monkeypatch.setattr(order_flow, 'place_order_with_risk', lambda *a, **k: ('test-order', {}))
    assert service.execute_signal('follower', event['id'], automatic=True)['status'] == 'SUBMITTED'
    service.reconcile_submissions()
    assert db.execute('SELECT status FROM copy_execution_events WHERE id = ?', (event['id'],)).fetchone()['status'] == 'EXECUTED'


def test_concurrent_approvals_submit_once(db, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from app.services import instrument_service, order_flow
    schema = db.execute('SELECT current_schema() AS name').fetchone()['name']
    db.execute("UPDATE follow_relationships SET execution_mode = 'LIVE'")
    db.commit()
    _, event = signal(db)
    @contextmanager
    def independent_connection():
        connection = PgConnection(_connect())
        connection.execute(f'SET search_path TO "{schema}"')
        try:
            yield connection
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()
    class Broker:
        VALIDITY_IOC = 'ioc'
        def positions(self):
            return {'net': []}
    calls = []
    def place(*a, **k):
        calls.append(k)
        return ('one-order', {})
    monkeypatch.setattr(service, 'get_db', independent_connection)
    monkeypatch.setattr(service, 'load_delta_credentials', lambda _: {'test': True})
    monkeypatch.setattr(service, 'create_broker_client', lambda *a, **k: Broker())
    monkeypatch.setattr(instrument_service, 'get_instrument_info', lambda *a: {'tick_size': 0.05})
    monkeypatch.setattr(order_flow, 'place_order_with_risk', place)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: service.execute_signal('follower', event['id']), range(2)))
    assert all(result['status'] in ('SUBMITTING', 'SUBMITTED') for result in results)
    assert len(calls) == 1


def test_roles_validation_and_non_retrying_broker_writes(monkeypatch):
    from fastapi import HTTPException
    from pydantic import ValidationError
    from app.routers.follower import subscriber, CopySettings
    from app.broker.delta import adapter
    with pytest.raises(HTTPException):
        subscriber({'role': 'host', 'app_user_id': 'host'})
    assert subscriber({'role': 'subscriber', 'app_user_id': 'follower'}) == 'follower'
    for values in ({'copy_mode': 'INVALID'}, {'copy_quantity': 0}, {'max_slippage_pct': float('nan')}, {'max_daily_orders': 101}):
        with pytest.raises(ValidationError):
            CopySettings(**values)
    calls = []
    def fail(*args, **kwargs):
        calls.append(args)
        raise adapter.requests.Timeout()
    monkeypatch.setattr(adapter.requests, 'request', fail)
    monkeypatch.setattr(adapter.time, 'sleep', lambda _: None)
    broker = adapter.DeltaBrokerClient('test-only', 'test-only')
    with pytest.raises(RuntimeError):
        broker._request('POST', '/v2/orders', body={'size': 1})
    assert len(calls) == 1
