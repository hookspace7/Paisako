from contextlib import contextmanager
import json

import pytest

from app.services import host_performance_service as performance
from test_follower_copy import db


@pytest.fixture
def setup(db, monkeypatch):
    @contextmanager
    def database():
        try:
            yield db
        except Exception:
            db.rollback()
            raise

    monkeypatch.setattr(performance, "get_db", database)
    return db


def test_compacts_delta_wallet_outcomes_into_daily_analytics(setup):
    fills = [
        {"id": "fill-win", "trade_id": "fill-win", "transaction_type": "SELL", "quantity": 2, "currency": "USD"},
        {"id": "fill-loss", "trade_id": "fill-loss", "transaction_type": "BUY", "quantity": 1, "currency": "USD"},
    ]
    wallet = [
        {"uuid": "outcome-win", "transaction_type": "cashflow", "amount": 100, "asset_symbol": "USD",
         "created_at": "2026-09-18T10:00:00Z", "meta_data": {"fill_uuid": "fill-win", "product_symbol": "BTCUSD", "position_size": 2, "entry_price": 100, "exit_price": 150}},
        {"uuid": "fee-win", "transaction_type": "commission", "amount": -2,
         "created_at": "2026-09-18T10:00:00Z", "meta_data": {"fill_uuid": "fill-win"}},
        {"uuid": "outcome-loss", "transaction_type": "cashflow", "amount": -40, "asset_symbol": "USD",
         "created_at": "2026-09-19T16:00:00Z", "meta_data": {"fill_uuid": "fill-loss", "product_symbol": "ETHUSD", "position_size": -1, "entry_price": 200, "exit_price": 240}},
        {"uuid": "fee-loss", "transaction_type": "commission", "amount": -1,
         "created_at": "2026-09-19T16:00:00Z", "meta_data": {"fill_uuid": "fill-loss"}},
        {"uuid": "funding", "transaction_type": "funding", "amount": 5,
         "created_at": "2026-09-19T18:00:00Z", "meta_data": {}},
    ]
    result = performance.sync_host_performance(
        "host",
        trades=fills,
        positions={"net": [{"quantity": 2, "last_price": 50, "unrealized_pnl": 20, "realized_pnl": 0}]},
        margins={"delta": {"net": 1000, "available": {"live_balance": 900}, "currency": "USD"}},
        wallet_transactions=wallet,
    )
    assert result["recentOutcomes"] == 2
    assert setup.execute("SELECT COUNT(*) AS count FROM host_recent_performance_trades").fetchone()["count"] == 2

    overview = performance.host_performance_overview("host", days=365)
    summary = overview["summary"]
    assert summary["realizedPnl"] == 62
    assert summary["unrealizedPnl"] == 20
    assert summary["totalPnl"] == 82
    assert summary["winningTrades"] == 1
    assert summary["losingTrades"] == 1
    assert summary["winRate"] == 50
    assert summary["profitFactor"] == pytest.approx(98 / 41)
    assert overview["breakdown"][0]["symbol"] == "BTCUSD"
    assert overview["dataQuality"]["source"] == "DELTA_LIVE"
    assert overview["chart"][-1]["cumulativePnl"] == 62

    first_page = performance.host_performance_overview("host", days=365, page=1, page_size=1)
    second_page = performance.host_performance_overview("host", days=365, page=2, page_size=1)
    assert first_page["pagination"] == {"page": 1, "pageSize": 1, "totalItems": 2, "totalPages": 2}
    assert second_page["pagination"]["page"] == 2
    assert first_page["recentTrades"][0]["id"] != second_page["recentTrades"][0]["id"]
    assert first_page["chart"] == second_page["chart"]
    assert first_page["summary"] == second_page["summary"]

    # Replaying the same broker window updates compact rows rather than duplicating history.
    performance.sync_host_performance(
        "host", trades=fills, positions={"net": []},
        margins={"delta": {"net": 1000, "available": {"cash": 900}, "currency": "USD"}},
        wallet_transactions=wallet,
    )
    assert setup.execute("SELECT COUNT(*) AS count FROM host_recent_performance_trades").fetchone()["count"] == 2
    assert setup.execute("SELECT COUNT(*) AS count FROM host_performance_daily").fetchone()["count"] >= 2


def test_without_closed_wallet_outcomes_does_not_invent_win_metrics(setup):
    performance.sync_host_performance(
        "host",
        trades=[],
        positions={"net": [{"quantity": 1, "mark_price": 100, "unrealized_pnl": 12, "realized_pnl": 4}]},
        margins={"delta": {"net": 500, "available": {"cash": 400}, "currency": "USD"}},
        wallet_transactions=[],
    )
    overview = performance.host_performance_overview("host", days=30)
    # Position realized P&L has no reliable reporting window; only wallet cashflows count.
    assert overview["summary"]["totalPnl"] == 12
    assert overview["summary"]["winRate"] is None
    assert overview["summary"]["profitFactor"] is None
    assert overview["dataQuality"]["closedOutcomeMetricsAvailable"] is False


def test_existing_broker_snapshot_is_compactly_backfilled_on_first_read(setup):
    setup.execute(
        """INSERT INTO host_broker_snapshots
           (id, host_user_id, state_hash, trades_payload, positions_payload, margins_payload, wallet_transactions_payload)
           VALUES ('snapshot', 'other', 'state', '[]', ?, ?, ?)""",
        (
            json.dumps({"net": [{"quantity": 1, "mark_price": 50, "unrealized_pnl": 7}]}),
            json.dumps({"delta": {"net": 250, "available": {"cash": 220}, "currency": "USD"}}),
            json.dumps([]),
        ),
    )
    setup.commit()
    overview = performance.host_performance_overview("other", days=30)
    assert overview["summary"]["equity"] == 250
    assert overview["summary"]["totalPnl"] == 7
    assert setup.execute("SELECT COUNT(*) AS count FROM host_performance_summary WHERE host_user_id = 'other'").fetchone()["count"] == 1
