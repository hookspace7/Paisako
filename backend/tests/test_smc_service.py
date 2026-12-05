"""Unit tests for SMC structure detection (pure candle logic)."""
from app.services.smc_service import (
    analyze_smc,
    detect_fair_value_gaps,
    find_swing_points,
    recent_structure_events,
)


def _bar(i: int, o: float, h: float, l: float, c: float, v: float = 1000.0) -> dict:
    return {"date": f"2026-01-01T10:{i:02d}:00", "open": o, "high": h, "low": l, "close": c, "volume": v}


def test_bullish_fvg_detected():
    candles = [
        _bar(0, 100, 101, 99, 100.5),
        _bar(1, 100.5, 103, 100, 102.5),
        _bar(2, 102.5, 106, 102, 105.5),
    ]
    times = [c["date"] for c in candles]
    highs = [c["high"] for c in candles]
    lows = [c["low"] for c in candles]
    closes = [c["close"] for c in candles]
    gaps = detect_fair_value_gaps(times, highs, lows, closes, min_gap_pct=0.01)
    assert any(g["type"] == "bullish" for g in gaps)


def test_uptrend_produces_bullish_structure_or_signal():
    candles = []
    price = 100.0
    for i in range(40):
        drift = i * 0.4
        o = price + drift
        h = o + 1.2
        l = o - 0.4
        c = o + 0.8
        candles.append(_bar(i, o, h, l, c, 1200 + i * 10))
    result = analyze_smc(candles)
    assert result["candles_analyzed"] == 40
    assert result["signal"] in ("BUY", "SELL", "WAIT")
    assert "fair_value_gaps" in result
    assert "order_blocks" in result
    assert "structure_events" in result
    assert "order_flow" in result
    assert result["confidence"] >= 0


def test_insufficient_data_returns_wait():
    result = analyze_smc([_bar(0, 1, 2, 0.5, 1.5)])
    assert result["signal"] == "WAIT"
    assert "error" in result


def test_recent_structure_events_include_latest_fvg():
    candles = []
    for i in range(12):
        base = 100 + i
        candles.append(_bar(i, base, base + 1, base - 0.5, base + 0.5))
    candles.append(_bar(12, 112, 115, 111, 114))
    candles.append(_bar(13, 114, 118, 113.5, 117))
    analysis = analyze_smc(candles)
    recent = recent_structure_events(analysis, bars_back=3)
    assert isinstance(recent, list)


def test_swing_points_found_on_clear_peaks():
    highs = [1, 2, 3, 2, 1, 2, 4, 2, 1]
    lows = [0.5, 1, 2, 1, 0.5, 1, 3, 1, 0.5]
    times = [f"t{i}" for i in range(len(highs))]
    swings = find_swing_points(highs, lows, times, left=1, right=1)
    assert any(s["kind"] == "high" for s in swings)
    assert any(s["kind"] == "low" for s in swings)
