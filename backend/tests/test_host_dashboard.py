import json

from app.services.copy_trading_service import _host_metrics


def test_dashboard_aggregates_days_and_distribution_without_inventing_pnl():
    def fill(symbol, day, payload):
        return {
            "trade_symbol": symbol,
            "detected_at": day + "T12:00:00Z",
            "quantity": 1,
            "average_price": 100,
            "raw_payload": json.dumps(payload),
        }

    metrics = _host_metrics([
        fill("BTCUSD", "2026-09-15", {"realized_pnl": 20}),
        fill("BTCUSD", "2026-09-15", {"realized_pnl": -5}),
        fill("ETHUSD", "2026-09-16", {}),
        fill("ETHUSD", "2026-09-14", {"profit": -10}),
        fill("BTCUSD", "2026-09-16", {}),
    ])
    assert metrics["dailyPnl"] == [
        {"date": "2026-09-14", "pnl": -10},
        {"date": "2026-09-15", "pnl": 15},
    ]
    assert metrics["tradeDistribution"] == [
        {"symbol": "BTCUSD", "count": 3},
        {"symbol": "ETHUSD", "count": 2},
    ]
    assert sum(point["pnl"] for point in metrics["dailyPnl"]) == metrics["realizedPnl"]


def test_empty_dashboard_has_no_chart_points():
    metrics = _host_metrics([])
    assert metrics["dailyPnl"] == []
    assert metrics["tradeDistribution"] == []
