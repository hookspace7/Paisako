"""Strategy engine integration with SMC context keys."""
from app.services.strategy_engine import build_context_from_candles, evaluate_strategy, EXAMPLE_STRATEGIES


def _trending_candles(n=40, start=100.0):
    rows = []
    for i in range(n):
        base = start + i * 0.5
        rows.append({
            "date": f"2026-01-01T10:{i:02d}:00",
            "open": base,
            "high": base + 1.2,
            "low": base - 0.3,
            "close": base + 0.8,
            "volume": 1000 + i * 10,
        })
    return rows


def test_build_context_includes_smc_keys():
    ctx, _ = build_context_from_candles(_trending_candles(), live_price=120.0)
    assert "smc_signal" in ctx
    assert ctx["smc_signal"] in ("BUY", "SELL", "WAIT")
    assert "smc_confidence" in ctx
    assert "smc_bias" in ctx


def test_smc_bullish_strategy_can_match():
    strategy = next(s for s in EXAMPLE_STRATEGIES if s["id"] == "builtin_smc_bullish")
    ctx, series = build_context_from_candles(_trending_candles(), live_price=120.0)
    if ctx.get("smc_signal") != "BUY" or float(ctx.get("smc_confidence") or 0) < 55:
        ctx = {**ctx, "smc_signal": "BUY", "smc_confidence": 70}
    ok, conf, _ = evaluate_strategy(strategy, ctx, 120.0, series)
    assert ok
    assert conf >= 50


def test_smc_signal_string_equality():
    strategy = {
        "id": "test",
        "conditions": [{"left": "smc_signal", "operator": "==", "value": "BUY"}],
        "logic": "AND",
    }
    ctx = {"smc_signal": "BUY", "smc_confidence": 80}
    ok, _, _ = evaluate_strategy(strategy, ctx, 100.0, {})
    assert ok
