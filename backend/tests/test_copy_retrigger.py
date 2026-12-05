from contextlib import contextmanager
from uuid import uuid4

import pytest

from test_follower_copy import db, signal
from app.services import copy_retrigger_service as retrigger
from app.services import follower_copy_service as copies


class Broker:
    broker_name = 'delta'
    def positions(self):
        return {'net': [{'tradingsymbol': 'BTCUSD', 'quantity': 2}]}
    def quote(self, symbols):
        return {'DELTA:BTCUSD': {'last_price': 110}}


@pytest.fixture
def setup(db, monkeypatch):
    @contextmanager
    def database():
        try:
            yield db
        except Exception:
            db.rollback()
            raise
    monkeypatch.setattr(retrigger, 'get_db', database)
    return db


def test_missed_signal_reopens_and_requests_are_idempotent(setup):
    _, event = signal(setup)
    copies.execute_signal('follower', event['id'], skip=True)
    request = str(uuid4())
    result = retrigger.retrigger_copy('host', request, Broker(), trade_id=event['host_trade_event_id'])
    assert result['notified'] == 1
    renewed = setup.execute('SELECT * FROM copy_execution_events WHERE id = ?', (event['id'],)).fetchone()
    assert renewed['status'] == 'AWAITING_APPROVAL'
    assert renewed['limit_price'] == 110
    assert renewed['retrigger_count'] == 1
    assert retrigger.retrigger_copy('host', request, Broker(), trade_id=event['host_trade_event_id']) == result
    assert retrigger.retrigger_copy('host', str(uuid4()), Broker(), trade_id=event['host_trade_event_id'])['notified'] == 0
    assert setup.execute('SELECT COUNT(*) AS n FROM copy_retrigger_history').fetchone()['n'] == 1
    assert copies.execute_signal('follower', event['id'])['status'] == 'PAPER_EXECUTED'


@pytest.mark.parametrize('status', ['PAPER_EXECUTED', 'EXECUTED', 'PARTIAL', 'SUBMITTING', 'SUBMITTED', 'UNKNOWN'])
def test_never_retriggers_success_or_uncertain_orders(setup, status):
    _, event = signal(setup)
    setup.execute('UPDATE copy_execution_events SET status = ?', (status,))
    setup.commit()
    assert retrigger.retrigger_copy('host', str(uuid4()), Broker(), trade_id=event['host_trade_event_id'])['notified'] == 0


def test_auto_followers_are_queued_and_new_followers_are_included(setup):
    _, event = signal(setup)
    setup.execute("UPDATE follow_relationships SET copy_mode = 'AUTO'")
    setup.execute("UPDATE copy_execution_events SET status = 'EXPIRED'")
    setup.execute("INSERT INTO follow_relationships (id, follower_user_id, host_user_id) VALUES ('new', 'other', 'host')")
    setup.commit()
    result = retrigger.retrigger_copy('host', str(uuid4()), Broker(), symbol='BTCUSD', side='BUY')
    assert result['notified'] == 2
    assert copies.execute_signal('follower', event['id'], automatic=True)['status'] == 'PAPER_EXECUTED'


def test_closed_wrong_owner_and_paused_are_rejected(setup):
    _, event = signal(setup)
    with pytest.raises(ValueError):
        retrigger.retrigger_copy('other', str(uuid4()), Broker(), trade_id=event['host_trade_event_id'])
    class Closed(Broker):
        def positions(self):
            return {'net': []}
    with pytest.raises(ValueError, match='no longer open'):
        retrigger.retrigger_copy('host', str(uuid4()), Closed(), trade_id=event['host_trade_event_id'])
    copies.pause_all('follower')
    assert retrigger.retrigger_copy('host', str(uuid4()), Broker(), trade_id=event['host_trade_event_id'])['notified'] == 0


def test_cancelled_attempts_still_count_towards_daily_limit(setup):
    _, event = signal(setup)
    setup.execute("UPDATE follow_relationships SET max_daily_orders = 1")
    setup.execute("UPDATE copy_execution_events SET status = 'CANCELLED', follower_order_id = 'cancelled-at-broker'")
    setup.commit()
    assert retrigger.retrigger_copy('host', str(uuid4()), Broker(), trade_id=event['host_trade_event_id'])['notified'] == 1
    assert copies.execute_signal('follower', event['id'])['status'] == 'SKIPPED'
