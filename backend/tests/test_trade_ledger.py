from contextlib import contextmanager
from datetime import datetime, timezone

import pytest

from test_follower_copy import db, signal
from app.services import follower_copy_service as copies
from app.services import trade_ledger_service as ledger


@pytest.fixture
def setup(db, monkeypatch):
    @contextmanager
    def database():
        try:
            yield db
        except Exception:
            db.rollback()
            raise
    monkeypatch.setattr(ledger, "get_db", database)
    return db


def test_persists_positions_fills_and_paper_copy_pnl_without_double_counting(setup):
    _, event = signal(setup)
    assert copies.execute_signal("follower", event["id"])["status"] == "PAPER_EXECUTED"
    ledger.persist_trade_ledger(
        "follower",
        "delta",
        [{"tradingsymbol": "BTCUSD", "exchange": "DELTA", "product": "NRML", "quantity": 2,
          "average_price": 100, "last_price": 110, "unrealized_pnl": 20, "realized_pnl": 0, "pnl": 20}],
        [{"trade_id": "manual-fill", "order_id": "manual-order", "tradingsymbol": "ETHUSD",
          "exchange": "DELTA", "transaction_type": "BUY", "quantity": 1, "average_price": 200}],
        [{"order_id": "manual-order", "status": "COMPLETE"}],
        marks={"BTCUSD": 110},
    )
    result = ledger.trade_ledger_overview("follower")
    assert result["positions"][0]["raw_payload"]
    assert result["fills"][0]["source"] == "REAL"
    assert result["summary"]["brokerPnl"] == 20
    assert result["summary"]["paperCopyPnl"] == pytest.approx(0.01)
    assert result["summary"]["totalPnl"] == pytest.approx(20.01)
    copy = setup.execute("SELECT * FROM copy_execution_events WHERE id = ?", (event["id"],)).fetchone()
    assert copy["execution_price"] == 100
    assert copy["current_price"] == 110
    assert copy["total_pnl"] == pytest.approx(0.01)


def test_maps_live_copy_fill_and_retains_closed_position(setup):
    _, event = signal(setup)
    setup.execute("""UPDATE copy_execution_events SET execution_mode = 'LIVE', status = 'EXECUTED',
        follower_order_id = 'copy-order', contract_value = 0.001 WHERE id = ?""", (event["id"],))
    setup.commit()
    position = {"tradingsymbol": "BTCUSD", "exchange": "DELTA", "product": "NRML", "quantity": 1,
                "average_price": 101, "last_price": 110, "unrealized_pnl": 9, "pnl": 9}
    fill = {"trade_id": "copy-fill", "order_id": "copy-order", "tradingsymbol": "BTCUSD",
            "exchange": "DELTA", "transaction_type": "BUY", "quantity": 1, "average_price": 101,
            "commission": 0.5}
    ledger.persist_trade_ledger("follower", "delta", [position], [fill], [], marks={"BTCUSD": 110})
    row = setup.execute("SELECT * FROM broker_trade_records WHERE broker_trade_id = 'copy-fill'").fetchone()
    assert row["source"] == "COPY"
    assert row["copy_event_id"] == event["id"]
    copy = setup.execute("SELECT * FROM copy_execution_events WHERE id = ?", (event["id"],)).fetchone()
    assert copy["filled_quantity"] == 1
    assert copy["execution_price"] == 101
    assert copy["total_pnl"] == pytest.approx(-0.491)
    result = ledger.trade_ledger_overview("follower")
    assert result["summary"]["totalPnl"] == 9

    ledger.persist_trade_ledger("follower", "delta", None, [fill], [])
    still_open = setup.execute("SELECT status FROM broker_position_records WHERE symbol = 'BTCUSD'").fetchone()
    assert still_open["status"] == "OPEN"

    ledger.persist_trade_ledger("follower", "delta", [], [fill], [])
    closed = setup.execute("SELECT * FROM broker_position_records WHERE symbol = 'BTCUSD'").fetchone()
    assert closed["status"] == "CLOSED"
    assert closed["closed_at"] is not None


def test_executed_paper_copy_refreshes_from_public_delta_mark(setup, monkeypatch):
    _, event = signal(setup)
    assert copies.execute_signal("follower", event["id"])["status"] == "PAPER_EXECUTED"
    monkeypatch.setattr(ledger, "prepare_copy_quote", lambda symbol: {
        "price": 120, "contract_value": 0.001, "currency": "USD", "tick_size": 0.5,
        "observed_at": datetime.now(timezone.utc), "price_source": "DELTA_PUBLIC_MARK",
    })
    pricing = ledger.refresh_copy_marks("follower")
    assert pricing["status"] == "LIVE"
    refreshed = setup.execute("SELECT * FROM copy_execution_events WHERE id = ?", (event["id"],)).fetchone()
    assert refreshed["current_price"] == 120
    assert refreshed["unrealized_pnl"] == pytest.approx(0.02)
    assert refreshed["total_pnl"] == pytest.approx(0.02)
    assert refreshed["price_source"] == "DELTA_PUBLIC_MARK"
