from test_follower_copy import db
from contextlib import contextmanager
from types import SimpleNamespace
import pytest
from app.services import user_service


@pytest.fixture
def real_hosts(db, monkeypatch):
    @contextmanager
    def database():
        try:
            yield db
        except Exception:
            db.rollback()
            raise
    monkeypatch.setattr(user_service, 'get_db', database)
    result = []
    for number in range(2):
        user = user_service.create_user(email=f'host{number}@test.local', password='test-password', full_name=f'Host {number}', role='host')
        profile = db.execute('SELECT id FROM host_profiles WHERE user_id = ?', (user['user_id'],)).fetchone()
        result.append(SimpleNamespace(username=user['username'], user_id=user['user_id'], profile_id=profile['id']))
    return result

from app.services import social_trading_service as social


def test_follow_and_start_paper_without_a_broker(db, monkeypatch, real_hosts):
    from contextlib import contextmanager
    @contextmanager
    def database():
        try:
            yield db
        except Exception:
            db.rollback()
            raise
    monkeypatch.setattr(social, 'get_db', database)
    host = real_hosts[0]
    followed = social.follow_trader(host.username, 'follower')
    assert followed['status'] == 'ACTIVE'
    result = social.start_paper_copy('follower', host.username, 10000, 1, 3)
    assert result['status'] == 'ACTIVE'
    session = social.active_paper_copy('follower')
    assert session['host_profile_id'] == host.profile_id
    assert session['virtual_capital'] == 10000
    relation = db.execute("SELECT * FROM follow_relationships WHERE follower_user_id = 'follower' AND host_user_id = ?", (host.user_id,)).fetchone()
    assert relation['execution_mode'] == 'PAPER'
    assert relation['copy_enabled'] is True


def test_start_paper_follows_host_and_can_restart_without_affecting_other_hosts(db, monkeypatch, real_hosts):
    from contextlib import contextmanager
    @contextmanager
    def database():
        yield db
    monkeypatch.setattr(social, 'get_db', database)
    first, second = real_hosts
    social.start_paper_copy('follower', first.username, 10000, 1, 3)
    db.execute("UPDATE follow_relationships SET execution_mode = 'LIVE', copy_mode = 'AUTO', copy_enabled = FALSE WHERE host_user_id = ?", (first.user_id,))
    db.commit()
    social.start_paper_copy('follower', first.username, 20000, 2, 4)
    social.start_paper_copy('follower', second.username, 5000, 1, 2)
    sessions = db.execute("SELECT * FROM paper_portfolios WHERE follower_user_id = 'follower' AND status = 'ACTIVE'").fetchall()
    assert len(sessions) == 2
    assert {row['host_profile_id'] for row in sessions} == {first.profile_id, second.profile_id}
    relation = db.execute("SELECT * FROM follow_relationships WHERE follower_user_id = 'follower' AND host_user_id = ?", (first.user_id,)).fetchone()
    assert relation['execution_mode'] == 'PAPER'
    assert relation['copy_mode'] == 'AUTO'
    assert relation['copy_enabled'] is False  # Restarting paper must preserve the user's pause.
    assert {item['username'] for item in social.list_following('follower')} == {first.username, second.username}


def test_paper_inputs_reject_invalid_values():
    import pytest
    from pydantic import ValidationError
    from app.routers.social import PaperCopyRequest
    for values in ({'capital': 0}, {'risk': -1}, {'leverage': 0}, {'capital': float('nan')}):
        with pytest.raises(ValidationError):
            PaperCopyRequest(host='test-host', **values)


def test_open_copies_block_unfollow_and_paper_restart(db, monkeypatch, real_hosts):
    from app.services import copy_trading_service, follower_copy_service
    from datetime import datetime, timezone
    @contextmanager
    def database():
        try:
            yield db
        except Exception:
            db.rollback()
            raise
    monkeypatch.setattr(social, 'get_db', database)
    host = real_hosts[0]
    social.follow_trader(host.username, 'follower')
    copy_trading_service.sync_host_trades([{'trade_id': 'entry', 'tradingsymbol': 'BTCUSD', 'transaction_type': 'BUY',
        'quantity': 1, 'average_price': 100, 'created_at': datetime.now(timezone.utc).isoformat()}], host_user_id=host.user_id, capture_snapshot=False)
    event = db.execute("SELECT id FROM copy_execution_events WHERE host_user_id = ?", (host.user_id,)).fetchone()
    assert follower_copy_service.execute_signal('follower', event['id'], automatic=True)['status'] == 'PAPER_EXECUTED'
    with pytest.raises(ValueError, match='Close existing copies'):
        social.unfollow_trader(host.username, 'follower')
    with pytest.raises(ValueError, match='Close existing copies'):
        social.start_paper_copy('follower', host.username, 10000, 1, 3)
    follower_copy_service.subscriber_close_copy('follower', event['id'])
    assert social.unfollow_trader(host.username, 'follower')['status'] == 'UNFOLLOWED'
