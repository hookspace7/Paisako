import copy
import math
from datetime import datetime, timedelta, timezone

import pytest

from app.services.smc_service import (
    _annotate_zones, _nearest_zone, analyze_smc, compute_order_flow,
    detect_liquidity_sweeps, detect_structure_events, find_swing_points,
)
from app.services.trade_validation import build_analysis_snapshot, prepare_candles, validate_trade

NOW = datetime(2026, 1, 10, 12, 30, tzinfo=timezone.utc)


def bars(n=150):
    rows = []
    for i in range(n):
        price = 100 + i * .08 + math.sin(i * 1.2) * .4
        rows.append(dict(date=(NOW - timedelta(hours=n - i)).isoformat(),
                         open=price - .1, high=price + .7, low=price - .7,
                         close=price, volume=1000))
    rows[-1]["volume"] = 1400
    return rows


def setup_case():
    rows = bars()
    price = rows[-1]["close"]
    smc = dict(structure_events=[dict(direction="bullish", index=len(rows) - 1, level=price - .1, type="BOS")],
               swing_points=[dict(kind="low", price=price - 1, index=len(rows) - 5)], order_blocks=[], fair_value_gaps=[])
    quality = dict(stale=False, invalid_rows=0, recent_gaps=0)
    return rows, smc, quality


def test_bearish_pressure_has_negative_sign_and_doji_is_neutral():
    assert compute_order_flow([110], [110], [100], [100], [1000])["bias"] == "bearish"
    assert compute_order_flow([100], [110], [100], [110], [1000])["bias"] == "bullish"
    assert compute_order_flow([105], [110], [100], [105], [1000])["bias"] == "neutral"


@pytest.mark.parametrize("side", ["bullish", "bearish"])
def test_filled_zones_do_not_reappear(side):
    zone = dict(type=side, top=105, bottom=100, index=0)
    annotated = _annotate_zones([zone], 103, kind="fvg", highs=[110, 106, 104], lows=[99, 99, 101])
    assert annotated[0]["mitigated"] is True
    assert not annotated[0]["in_zone"]


def test_order_block_nearest_zone_without_mid_does_not_crash():
    zone = dict(type="bearish", top=105, bottom=100, index=0)
    assert _nearest_zone([zone], 103, "bearish") == zone
    rows = [dict(date=str(i), open=100, high=101, low=99, close=100, volume=1000) for i in range(15)]
    rows += [dict(date="15", open=100, high=108, low=100, close=108, volume=1000),
             dict(date="16", open=108, high=109, low=99, close=99, volume=1000)]
    assert "signal" in analyze_smc(rows)


def test_structure_events_are_prefix_invariant_and_not_repeated():
    # Alternating swings and breaks, followed by a later reversal.
    closes = [100, 104, 101, 99, 102, 105, 108, 104, 103, 107, 110, 105, 100, 98, 102, 95, 96, 94, 93, 90]
    highs, lows = [x + .5 for x in closes], [x - .5 for x in closes]
    times = [str(i) for i in range(len(closes))]
    def events(n):
        swings = find_swing_points(highs[:n], lows[:n], times[:n])
        return detect_structure_events(times[:n], highs[:n], lows[:n], closes[:n], swings)
    full = events(len(closes))
    assert full
    for n in range(8, len(closes)):
        assert events(n) == [e for e in full if e["index"] < n]
    references = [(e["reference_swing"]["kind"], e["reference_swing"]["index"]) for e in full]
    assert len(references) == len(set(references))


def test_swings_cannot_be_used_before_confirmation():
    swings = [dict(kind="high", index=0, confirmed_index=4, price=105),
              dict(kind="low", index=1, confirmed_index=3, price=95)]
    assert not detect_structure_events([str(i) for i in range(5)], [110] * 5, [90] * 5, [100, 100, 108, 100, 100], swings)


def test_sweeps_consume_liquidity_and_use_correct_side():
    swings = [dict(kind="high", index=0, confirmed_index=0, price=105)]
    result = detect_liquidity_sweeps(["0", "1", "2"], [105, 106, 107], [99] * 3, [100] * 3, swings)
    assert len(result) == 1
    assert result[0]["label"] == "buy_side_liquidity_grab"


def test_forming_candle_cannot_change_decision():
    rows = bars()
    original = build_analysis_snapshot(rows, "60minute", now=NOW)
    rows.append(dict(date=NOW.replace(minute=0).isoformat(), open=200, high=300, low=1, close=2, volume=1e8))
    changed = build_analysis_snapshot(rows, "60minute", now=NOW)
    assert changed["data_quality"]["forming_candles"] == 1
    for key in ("checks", "signal", "levels", "blockers"):
        assert changed["validation"][key] == original["validation"][key]


def test_normalization_sorts_deduplicates_rejects_invalid_and_flags_gaps():
    rows = bars()
    rows.pop(-5)
    rows += [rows[0], {**rows[1], "close": float("nan")}, {**rows[2], "high": -1}]
    chart, closed, quality = prepare_candles(list(reversed(rows)), "60minute", now=NOW)
    assert len(chart) == len(closed) == 149
    assert quality["invalid_rows"] == 2
    assert quality["duplicates_removed"] == 1
    assert quality["recent_gaps"] == 1
    assert chart == sorted(chart, key=lambda x: x["date"])


def test_no_volume_or_short_history_returns_wait():
    rows = bars()
    for row in rows:
        row["volume"] = 0
    result = build_analysis_snapshot(rows, "60minute", now=NOW)
    assert result["signal"] == "WAIT"
    assert result["validation"]["checks"][3]["value"] is None
    assert build_analysis_snapshot(rows[:20], "60minute", now=NOW)["signal"] == "WAIT"


def test_five_checks_agree_and_risk_levels_have_two_r_room():
    result = validate_trade(*setup_case())
    assert result["signal"] == "BUY"
    assert result["agreement"] == 5
    levels = result["levels"]
    assert levels["invalidation"] < levels["reference"] < levels["target"]
    assert levels["target"] - levels["reference"] == pytest.approx(2 * levels["risk_per_unit"])
    assert "probability" not in result


def test_symmetric_bearish_case_can_pass():
    rows, smc, quality = setup_case()
    for row in rows:
        row.update(open=300 - row["open"], close=300 - row["close"], high=300 - row["low"], low=300 - row["high"])
    smc["structure_events"][0].update(direction="bearish", level=300 - smc["structure_events"][0]["level"])
    smc["swing_points"][0].update(kind="high", price=300 - smc["swing_points"][0]["price"])
    result = validate_trade(rows, smc, quality)
    assert result["signal"] == "SELL"
    assert result["levels"]["invalidation"] > result["levels"]["reference"] > result["levels"]["target"]


@pytest.mark.parametrize("field", ["stale", "invalid_rows", "recent_gaps"])
def test_data_quality_blocks_otherwise_valid_setup(field):
    rows, smc, quality = setup_case()
    quality[field] = True
    assert validate_trade(rows, smc, quality)["signal"] == "WAIT"


def test_stale_structure_and_nearby_obstacle_block_entries():
    rows, smc, quality = setup_case()
    old = copy.deepcopy(smc)
    old["structure_events"][0]["index"] -= 12
    assert validate_trade(rows, old, quality)["signal"] == "WAIT"
    smc["swing_points"].append(dict(kind="high", price=rows[-1]["close"] + 1, index=140))
    result = validate_trade(rows, smc, quality)
    assert result["signal"] == "WAIT"
    assert any("2R" in reason for reason in result["blockers"])


def test_session_daily_bar_closes_at_indian_market_close():
    row = dict(date="2026-01-09T00:00:00", open=100, high=102, low=99, close=101, volume=1000)
    _, before, _ = prepare_candles([row], "day", continuous=False, now=datetime(2026, 1, 9, 9, 59, tzinfo=timezone.utc))
    _, after, _ = prepare_candles([row], "day", continuous=False, now=datetime(2026, 1, 9, 10, 1, tzinfo=timezone.utc))
    assert not before
    assert len(after) == 1
    assert after[0]["date"].startswith("2026-01-09")


def test_delta_requests_recent_bounded_window_and_utc_dates(monkeypatch):
    from app.services import delta_market
    captured = {}
    def fetch(path, params):
        captured.update(params)
        return [dict(time=params["end"] - 3600, open=100, high=102, low=99, close=101, volume=1000)]
    monkeypatch.setattr(delta_market, "_get", fetch)
    rows = delta_market.candles("DELTA:GOLD", interval="60minute", days=180)
    assert captured["symbol"] == "XAUTUSD"
    assert captured["resolution"] == "1h"
    assert captured["end"] - captured["start"] == 1998 * 3600
    assert rows[0]["date"].endswith("+00:00")
    with pytest.raises(ValueError):
        delta_market.candles("BTCUSD", interval="10minute")


def test_alert_dedupe_ignores_rolling_array_indices(monkeypatch):
    from types import SimpleNamespace
    from app.services import smc_alert_service as alerts
    rows = bars()
    monkeypatch.setattr(alerts, "_state", {})
    monkeypatch.setattr(alerts, "_fetch_intraday_candles", lambda *a: rows)
    analysis = {"candles_analyzed": 150, "signal": "WAIT", "structure_events": [
        {"type": "BOS", "direction": "bullish", "time": "2026-01-10T11:00:00+00:00", "level": 100, "index": 149}]}
    monkeypatch.setattr(alerts, "build_analysis_snapshot", lambda *a, **kw: analysis)
    monkeypatch.setattr(alerts, "normalize_symbol_for_broker", lambda broker, symbol: symbol)
    broker = SimpleNamespace(broker_name="delta")
    assert len(alerts.scan_smc_alerts("test", broker, "DELTA:BTCUSD")) == 1
    analysis["structure_events"][0]["index"] = 148
    assert alerts.scan_smc_alerts("test", broker, "DELTA:BTCUSD") == []
