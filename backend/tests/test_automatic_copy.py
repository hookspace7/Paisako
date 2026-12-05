"""Automatic copying is tested against isolated schemas and fake broker quotes."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import pytest

from test_follower_copy import db, signal
from app.services import follower_copy_service as service, copy_pricing


def automatic(db, quantity=1):
    db.execute("UPDATE follow_relationships SET copy_mode = 'AUTO', copy_quantity = ?", (quantity,))
    db.commit()


def execute(event):
    return service.execute_signal('follower', event['id'], automatic=True)


def test_new_subscription_defaults_to_automatic_paper(db):
    db.execute("INSERT INTO follow_relationships (id, follower_user_id, host_user_id) VALUES ('new', 'other', 'host')")
    row = db.execute("SELECT * FROM follow_relationships WHERE id = 'new'").fetchone()
    assert row['copy_mode'] == 'AUTO'
    assert row['execution_mode'] == 'PAPER'


def test_paper_uses_current_quote_not_host_price(db, monkeypatch):
    automatic(db)
    monkeypatch.setattr(copy_pricing, 'prepare_copy_quote', lambda *a, **k: {
        'price': 100.2, 'contract_value': .001, 'currency': 'USD', 'tick_size': .05,
    })
    _, event = signal(db)
    assert execute(event)['status'] == 'PAPER_EXECUTED'
    row = db.execute('SELECT * FROM copy_execution_events WHERE id = ?', (event['id'],)).fetchone()
    assert row['execution_price'] == pytest.approx(100.2)
    assert row['contract_value'] == pytest.approx(.001)
    assert row['remaining_quantity'] == 1
    assert row['price_source'] == 'DELTA_PUBLIC_MARK'


def test_quote_failure_does_not_fabricate_execution(db, monkeypatch):
    automatic(db)
    def unavailable(*a, **k):
        raise ValueError('Market quote unavailable')
    monkeypatch.setattr(copy_pricing, 'prepare_copy_quote', unavailable)
    _, event = signal(db)
    assert execute(event)['status'] == 'FAILED'
    assert db.execute('SELECT filled_quantity FROM copy_execution_events WHERE id = ?', (event['id'],)).fetchone()['filled_quantity'] == 0


def test_paper_slippage_is_enforced(db, monkeypatch):
    automatic(db)
    monkeypatch.setattr(copy_pricing, 'prepare_copy_quote', lambda *a, **k: {'price': 102, 'contract_value': .001, 'currency': 'USD'})
    _, event = signal(db)
    assert execute(event)['status'] == 'FAILED'


def test_host_partial_and_full_close_realize_only_owned_paper_contracts(db, monkeypatch):
    automatic(db, 4)
    _, entry = signal(db, 'open', quantity=10, meta_data={'new_position': {'size': 10}})
    assert execute(entry)['status'] == 'PAPER_EXECUTED'
    monkeypatch.setattr(copy_pricing, 'prepare_copy_quote', lambda *a, **k: {'price': 110, 'contract_value': .001, 'currency': 'USD'})
    _, partial = signal(db, 'half', transaction_type='SELL', quantity=5, average_price=110, meta_data={'new_position': {'size': 5}})
    assert partial['signal_kind'] == 'REDUCE'
    assert execute(partial)['status'] == 'PAPER_EXECUTED'
    lot = db.execute('SELECT * FROM copy_execution_events WHERE id = ?', (entry['id'],)).fetchone()
    assert lot['remaining_quantity'] == 2
    assert lot['realized_pnl'] == pytest.approx(.02)
    assert lot['closed_at'] is None
    _, close = signal(db, 'close', transaction_type='SELL', quantity=5, average_price=110, meta_data={'new_position': {'size': 0}})
    assert execute(close)['status'] == 'PAPER_EXECUTED'
    assert execute(close)['status'] == 'PAPER_EXECUTED'
    lot = db.execute('SELECT * FROM copy_execution_events WHERE id = ?', (entry['id'],)).fetchone()
    assert lot['remaining_quantity'] == 0
    assert lot['realized_pnl'] == pytest.approx(.04)
    assert lot['unrealized_pnl'] == 0
    assert lot['closed_at'] is not None


def test_reduction_without_owned_position_cannot_open_short(db):
    automatic(db)
    _, event = signal(db, 'close', transaction_type='SELL', quantity=2, meta_data={'new_position': {'size': 0}})
    assert execute(event)['status'] == 'SKIPPED'


def test_reduce_only_without_snapshot_uses_host_ledger(db, monkeypatch):
    automatic(db, 4)
    _, entry = signal(db, 'open', quantity=10, meta_data={'new_position': {'size': 10}})
    assert execute(entry)['status'] == 'PAPER_EXECUTED'
    monkeypatch.setattr(copy_pricing, 'prepare_copy_quote', lambda *a, **k: {'price': 110, 'contract_value': .001, 'currency': 'USD'})
    _, close = signal(db, 'close', transaction_type='SELL', quantity=10, average_price=110, reduce_only=True)
    assert close is not None
    assert close['signal_kind'] == 'REDUCE'
    assert execute(close)['status'] == 'PAPER_EXECUTED'
    lot = db.execute('SELECT * FROM copy_execution_events WHERE id = ?', (entry['id'],)).fetchone()
    assert lot['remaining_quantity'] == 0
    assert lot['closed_at'] is not None


def test_subscriber_can_close_open_copy_without_host_fill(db, monkeypatch):
    automatic(db, 2)
    _, entry = signal(db, 'open', quantity=4, meta_data={'new_position': {'size': 4}})
    assert execute(entry)['status'] == 'PAPER_EXECUTED'
    monkeypatch.setattr(copy_pricing, 'prepare_copy_quote', lambda *a, **k: {'price': 105, 'contract_value': .001, 'currency': 'USD'})
    result = service.subscriber_close_copy('follower', entry['id'])
    assert result['status'] == 'PAPER_EXECUTED'
    lot = db.execute('SELECT * FROM copy_execution_events WHERE id = ?', (entry['id'],)).fetchone()
    assert lot['remaining_quantity'] == 0
    assert lot['closed_at'] is not None


def test_reduction_waits_for_unconfirmed_entry(db):
    automatic(db)
    _, entry = signal(db)
    db.execute("UPDATE copy_execution_events SET status = 'UNKNOWN' WHERE id = ?", (entry['id'],))
    db.commit()
    _, close = signal(db, 'close', transaction_type='SELL', quantity=2, meta_data={'new_position': {'size': 0}})
    assert execute(close)['status'] == 'QUEUED'


def test_unknown_order_is_resolved_by_client_id_not_resubmitted(db, monkeypatch):
    automatic(db)
    _, event = signal(db)
    db.execute("UPDATE copy_execution_events SET status = 'UNKNOWN', execution_mode = 'LIVE', contract_value = .001")
    db.commit()
    class Broker:
        def order_by_client_id(self, tag):
            assert tag == service.client_order_tag(event)
            return {'id': 'confirmed-on-exchange', 'status': 'CLOSED', 'filled_quantity': 1,
                    'average_price': 100, 'paid_commission': .01, 'commission': 99}
    monkeypatch.setattr(service, 'load_delta_credentials', lambda _: {'fake': True})
    monkeypatch.setattr(service, 'create_broker_client', lambda *a, **k: Broker())
    service.reconcile_submissions()
    row = db.execute('SELECT * FROM copy_execution_events WHERE id = ?', (event['id'],)).fetchone()
    assert row['status'] == 'EXECUTED'
    assert row['follower_order_id'] == 'confirmed-on-exchange'
    assert row['fees'] == pytest.approx(.01)


def test_monitor_copies_new_fill_without_any_browser_action(db, monkeypatch):
    automatic(db)
    from app.services import trade_ledger_service
    class Broker:
        def trades(self):
            return [{'trade_id': 'background', 'tradingsymbol': 'BTCUSD', 'transaction_type': 'BUY',
                     'quantity': 2, 'average_price': 100, 'created_at': datetime.now(timezone.utc).isoformat()}]
    monkeypatch.setattr(service, 'load_delta_credentials', lambda uid: {'fake': True} if uid == 'host' else None)
    monkeypatch.setattr(service, 'create_broker_client', lambda *a, **k: Broker())
    monkeypatch.setattr(service, 'close_db', lambda: None)
    monkeypatch.setattr(trade_ledger_service, 'refresh_copy_marks', lambda _: {})
    service.monitor_once()
    service.monitor_once()
    rows = db.execute('SELECT * FROM copy_execution_events').fetchall()
    assert len(rows) == 1
    assert rows[0]['status'] == 'PAPER_EXECUTED'


def test_ordinary_opposite_fill_closes_without_reduce_flag(db):
    automatic(db, 2)
    _, entry = signal(db, 'ordinary-entry', quantity=4)
    assert execute(entry)['status'] == 'PAPER_EXECUTED'
    _, close = signal(db, 'ordinary-close', quantity=4, transaction_type='SELL')
    assert close['signal_kind'] == 'REDUCE'
    assert execute(close)['status'] == 'PAPER_EXECUTED'
    assert db.execute('SELECT remaining_quantity FROM copy_execution_events WHERE id = ?', (entry['id'],)).fetchone()['remaining_quantity'] == 0


def test_manual_copy_setting_is_preserved(db):
    from app.routers.follower import CopySettings
    service.update_settings('follower', 'host', CopySettings(copy_mode='MANUAL').model_dump())
    _, event = signal(db)
    assert event['status'] == 'AWAITING_APPROVAL'
    assert execute(event)['status'] == 'AWAITING_APPROVAL'
    assert service.execute_signal('follower', event['id'])['status'] == 'PAPER_EXECUTED'


def test_paused_entries_still_allow_host_exit(db):
    automatic(db)
    _, entry = signal(db)
    assert execute(entry)['status'] == 'PAPER_EXECUTED'
    service.pause_all('follower')
    _, close = signal(db, 'exit-after-pause', transaction_type='SELL', quantity=2)
    assert execute(close)['status'] == 'PAPER_EXECUTED'


def test_live_open_and_close_fan_out_to_each_subscribers_own_broker(db, monkeypatch):
    from app.services import instrument_service, order_flow
    db.execute("UPDATE follow_relationships SET execution_mode = 'LIVE', copy_mode = 'AUTO'")
    db.execute("""INSERT INTO follow_relationships (id, follower_user_id, host_user_id, copy_mode, execution_mode, updated_at)
        VALUES ('other-follow', 'other', 'host', 'AUTO', 'LIVE', CURRENT_TIMESTAMP - INTERVAL '1 minute')""")
    db.execute("UPDATE follow_relationships SET match_host_quantity = TRUE WHERE follower_user_id = 'follower'")
    db.commit()
    positions, orders, calls = {}, {}, []
    class Broker:
        VALIDITY_IOC = 'ioc'
        def __init__(self, owner): self.owner = owner
        def positions(self): return {'net': [{'tradingsymbol': 'BTCUSD', 'quantity': positions.get(self.owner, 0)}]}
        def order_history(self, order_id): return [orders[order_id]]
    def place(broker, key, **values):
        assert key == 'copy:' + broker.owner
        calls.append((broker.owner, values))
        qty = values['quantity']
        positions[broker.owner] = positions.get(broker.owner, 0) + (qty if values['transaction_type'] == 'BUY' else -qty)
        order_id = str(len(calls))
        orders[order_id] = {'filled_quantity': qty, 'status': 'CLOSED', 'average_price': 100}
        return order_id, {}
    monkeypatch.setattr(service, 'load_delta_credentials', lambda uid: {'owner': uid, 'base_url': 'https://api.india.delta.exchange'})
    monkeypatch.setattr(service, 'create_broker_client', lambda *a, **kw: Broker(kw['credentials']['owner']))
    monkeypatch.setattr(instrument_service, 'get_instrument_info', lambda *a: {'tick_size': .05})
    monkeypatch.setattr(order_flow, 'place_order_with_risk', place)
    for name, side in [('fanout-entry', 'BUY'), ('fanout-close', 'SELL')]:
        signal(db, name, transaction_type=side, quantity=3)
        for event in db.execute("SELECT * FROM copy_execution_events WHERE status = 'QUEUED'").fetchall():
            assert service.execute_signal(event['follower_user_id'], event['id'], automatic=True)['status'] == 'SUBMITTED'
            assert service.execute_signal(event['follower_user_id'], event['id'], automatic=True)['status'] == 'SUBMITTED'
        service.reconcile_submissions()
    assert len(calls) == 4
    assert [values['quantity'] for owner, values in calls if owner == 'follower'] == [3, 3]
    assert [values['quantity'] for owner, values in calls if owner == 'other'] == [1, 1]
    assert positions == {'follower': 0, 'other': 0}
    assert all(values['reduce_only'] for _, values in calls[2:])
    assert db.execute("SELECT COUNT(*) AS n FROM copy_execution_events WHERE signal_kind = 'OPEN' AND remaining_quantity > 0").fetchone()['n'] == 0


@pytest.mark.parametrize('fraction', ['1', '12', '123', '1234', '12345', '123456'])
def test_postgres_fractional_timestamps_are_supported_on_python39(fraction):
    parsed = service.timestamp('2026-11-29 22:34:21.' + fraction + '+05:30')
    assert parsed is not None
    assert parsed.hour == 17
    assert parsed.microsecond == int(fraction.ljust(6, '0'))
