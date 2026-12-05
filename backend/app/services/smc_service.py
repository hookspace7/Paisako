"""
Smart Money Concepts (SMC) / ICT-style structure analysis on OHLCV candles.

Detects:
- Fair Value Gaps (FVG)
- Order Blocks (OB)
- Break of Structure (BOS) and Change of Character (CHoCH)
- Liquidity sweeps (stop hunts)
- Order-flow proxies from volume + candle anatomy (no L2/tick data)
- Premium / discount relative to the current dealing range
- Composite BUY / SELL / WAIT signals with confluence scoring
"""
from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple

from app.services.indicator_service import atr, candle_body_ratio, last_defined

Side = Literal["bullish", "bearish"]
Signal = Literal["BUY", "SELL", "WAIT"]


def _ohlc(candles: Sequence[Dict[str, Any]]) -> Tuple[List[str], List[float], List[float], List[float], List[float], List[float]]:
    times: List[str] = []
    opens, highs, lows, closes, volumes = [], [], [], [], []
    for row in candles:
        times.append(str(row.get("date") or row.get("time") or ""))
        opens.append(float(row["open"]))
        highs.append(float(row["high"]))
        lows.append(float(row["low"]))
        closes.append(float(row["close"]))
        volumes.append(float(row.get("volume") or 0))
    return times, opens, highs, lows, closes, volumes


def find_swing_points(
    highs: Sequence[float],
    lows: Sequence[float],
    times: Sequence[str],
    left: int = 2,
    right: int = 2,
) -> List[Dict[str, Any]]:
    """Fractal swing highs and lows."""
    n = min(len(highs), len(lows), len(times))
    swings: List[Dict[str, Any]] = []
    for i in range(left, n - right):
        window_highs = [highs[j] for j in range(i - left, i + right + 1)]
        window_lows = [lows[j] for j in range(i - left, i + right + 1)]
        if highs[i] == max(window_highs) and window_highs.count(highs[i]) == 1:
            swings.append({"index": i, "confirmed_index": i + right, "time": times[i], "price": highs[i], "kind": "high"})
        if lows[i] == min(window_lows) and window_lows.count(lows[i]) == 1:
            swings.append({"index": i, "confirmed_index": i + right, "time": times[i], "price": lows[i], "kind": "low"})
    swings.sort(key=lambda item: item["index"])
    return swings


def _label_swings(swings: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Tag HH/HL/LH/LL relative to prior swing of same kind."""
    last_high: Optional[float] = None
    last_low: Optional[float] = None
    labeled: List[Dict[str, Any]] = []
    for swing in swings:
        item = dict(swing)
        if swing["kind"] == "high":
            if last_high is None:
                item["structure"] = "H"
            elif swing["price"] > last_high:
                item["structure"] = "HH"
            else:
                item["structure"] = "LH"
            last_high = swing["price"]
        else:
            if last_low is None:
                item["structure"] = "L"
            elif swing["price"] > last_low:
                item["structure"] = "HL"
            else:
                item["structure"] = "LL"
            last_low = swing["price"]
        labeled.append(item)
    return labeled


def detect_fair_value_gaps(
    times: Sequence[str],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    *,
    min_gap_pct: float = 0.02,
    opens: Optional[Sequence[float]] = None,
) -> List[Dict[str, Any]]:
    """
    3-candle FVG: gap between candle[i-2] and candle[i] with displacement at i-1.
    Bullish: low[i] > high[i-2]. Bearish: high[i] < low[i-2].
    """
    n = min(len(times), len(highs), len(lows), len(closes))
    gaps: List[Dict[str, Any]] = []
    for i in range(2, n):
        ref = closes[i] or 1.0
        displacement = opens is None or abs(closes[i - 1] - opens[i - 1]) >= (highs[i - 1] - lows[i - 1]) * 0.6
        if lows[i] > highs[i - 2] and displacement and (opens is None or closes[i - 1] > opens[i - 1]):
            gap = lows[i] - highs[i - 2]
            if gap / ref * 100 >= min_gap_pct:
                gaps.append({
                    "type": "bullish",
                    "top": lows[i],
                    "bottom": highs[i - 2],
                    "mid": (lows[i] + highs[i - 2]) / 2,
                    "time": times[i - 1],
                    "formed_at": times[i],
                    "index": i,
                    "gap_size": gap,
                })
        if highs[i] < lows[i - 2] and displacement and (opens is None or closes[i - 1] < opens[i - 1]):
            gap = lows[i - 2] - highs[i]
            if gap / ref * 100 >= min_gap_pct:
                gaps.append({
                    "type": "bearish",
                    "top": lows[i - 2],
                    "bottom": highs[i],
                    "mid": (lows[i - 2] + highs[i]) / 2,
                    "time": times[i - 1],
                    "formed_at": times[i],
                    "index": i,
                    "gap_size": gap,
                })
    return gaps


def detect_order_blocks(
    times: Sequence[str],
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    atr_series: Sequence[Optional[float]],
    *,
    impulse_atr_mult: float = 1.2,
    lookback: int = 3,
) -> List[Dict[str, Any]]:
    """Last opposing candle before an impulsive move (body > ATR * mult)."""
    n = min(len(times), len(opens), len(highs), len(lows), len(closes), len(atr_series))
    blocks: List[Dict[str, Any]] = []
    for i in range(lookback, n):
        atr_val = atr_series[i - 1]
        if atr_val is None or atr_val <= 0:
            continue
        body = abs(closes[i] - opens[i])
        if body < atr_val * impulse_atr_mult:
            continue
        bullish_move = closes[i] > opens[i]
        if bullish_move and closes[i] <= max(highs[i - lookback:i]):
            continue
        if not bullish_move and closes[i] >= min(lows[i - lookback:i]):
            continue
        for j in range(i - 1, max(-1, i - lookback - 1), -1):
            if j < 0:
                break
            bearish = closes[j] < opens[j]
            bullish = closes[j] > opens[j]
            if bullish_move and bearish:
                blocks.append({
                    "type": "bullish",
                    "top": highs[j],
                    "bottom": lows[j],
                    "mid": (highs[j] + lows[j]) / 2,
                    "time": times[j],
                    "impulse_time": times[i],
                    "index": j,
                    "formed_index": i,
                    "strength": round(body / atr_val, 2),
                })
                break
            if not bullish_move and bullish:
                blocks.append({
                    "type": "bearish",
                    "top": highs[j],
                    "bottom": lows[j],
                    "mid": (highs[j] + lows[j]) / 2,
                    "time": times[j],
                    "impulse_time": times[i],
                    "index": j,
                    "formed_index": i,
                    "strength": round(body / atr_val, 2),
                })
                break
    return blocks


def detect_structure_events(
    times: Sequence[str],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    swings: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """BOS (continuation) and CHoCH (reversal) from swing breaks on close."""
    events: List[Dict[str, Any]] = []
    if len(swings) < 2:
        return events
    swing_highs = [s for s in swings if s["kind"] == "high"]
    swing_lows = [s for s in swings if s["kind"] == "low"]
    trend: Optional[Side] = None
    broken = set()

    n = len(closes)
    for i in range(1, n):
        close = closes[i]
        prior_highs = [s for s in swing_highs if s.get("confirmed_index", s["index"]) < i]
        prior_lows = [s for s in swing_lows if s.get("confirmed_index", s["index"]) < i]
        if not prior_highs or not prior_lows:
            continue
        last_high = prior_highs[-1]
        last_low = prior_lows[-1]
        if close > last_high["price"] and ("high", last_high["index"]) not in broken:
            kind = "CHoCH" if trend == "bearish" else "BOS"
            events.append({
                "type": kind,
                "direction": "bullish",
                "time": times[i],
                "level": last_high["price"],
                "index": i,
                "reference_swing": last_high,
            })
            broken.add(("high", last_high["index"]))
            trend = "bullish"
        if close < last_low["price"] and ("low", last_low["index"]) not in broken:
            kind = "CHoCH" if trend == "bullish" else "BOS"
            events.append({
                "type": kind,
                "direction": "bearish",
                "time": times[i],
                "level": last_low["price"],
                "index": i,
                "reference_swing": last_low,
            })
            broken.add(("low", last_low["index"]))
            trend = "bearish"
    return events


def detect_liquidity_sweeps(
    times: Sequence[str],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    swings: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Wick beyond a swing level then close back inside — stop hunt proxy."""
    sweeps: List[Dict[str, Any]] = []
    swing_highs = [s for s in swings if s["kind"] == "high"]
    swing_lows = [s for s in swings if s["kind"] == "low"]
    consumed = set()
    n = len(closes)
    for i in range(1, n):
        for sh in reversed(swing_highs):
            key = ("high", sh["index"])
            if sh.get("confirmed_index", sh["index"]) >= i or key in consumed:
                continue
            if highs[i] > sh["price"]:
                consumed.add(key)
            if highs[i] > sh["price"] and closes[i] < sh["price"]:
                sweeps.append({
                    "type": "bearish",
                    "time": times[i],
                    "swept_level": sh["price"],
                    "wick_high": highs[i],
                    "close": closes[i],
                    "index": i,
                    "label": "buy_side_liquidity_grab",
                })
        for sl in reversed(swing_lows):
            key = ("low", sl["index"])
            if sl.get("confirmed_index", sl["index"]) >= i or key in consumed:
                continue
            if lows[i] < sl["price"]:
                consumed.add(key)
            if lows[i] < sl["price"] and closes[i] > sl["price"]:
                sweeps.append({
                    "type": "bullish",
                    "time": times[i],
                    "swept_level": sl["price"],
                    "wick_low": lows[i],
                    "close": closes[i],
                    "index": i,
                    "label": "sell_side_liquidity_grab",
                })
    return sweeps


def compute_order_flow(
    opens: Sequence[float],
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    volumes: Sequence[float],
    *,
    window: int = 20,
) -> Dict[str, Any]:
    """
    OHLCV order-flow proxy (not true tape/L2):
    - Per-bar buying/selling pressure from candle shape * volume
    - Cumulative delta trend over recent window
    """
    n = min(len(opens), len(highs), len(lows), len(closes), len(volumes))
    pressures: List[float] = []
    for i in range(n):
        h, l, o, c, v = highs[i], lows[i], opens[i], closes[i], volumes[i]
        rng = h - l
        if rng <= 0 or v <= 0:
            pressures.append(0.0)
            continue
        pressures.append(v * (c - o) / rng)

    recent = pressures[-window:] if window > 0 else pressures
    cumulative = sum(recent)
    avg_vol = sum(volumes[-window:]) / max(1, len(volumes[-window:]))
    last_pressure = pressures[-1] if pressures else 0.0
    bodies = candle_body_ratio(opens, highs, lows, closes)
    last_body = bodies[-1] if bodies else 0.0

    bias: Side | str = "neutral"
    total_volume = sum(volumes[-window:])
    if cumulative > total_volume * 0.15:
        bias = "bullish"
    elif cumulative < -total_volume * 0.15:
        bias = "bearish"

    absorption = None
    if n > 0 and volumes[-1] > avg_vol * 1.5 and last_body < 0.35:
        absorption = "selling_absorbed" if closes[-1] >= opens[-1] else "buying_absorbed"

    return {
        "bias": bias,
        "cumulative_delta": round(cumulative, 4),
        "last_bar_pressure": round(last_pressure, 4),
        "last_body_ratio": round(last_body, 3),
        "avg_volume": round(avg_vol, 4),
        "absorption": absorption,
        "window": window,
    }


def premium_discount_zone(
    highs: Sequence[float],
    lows: Sequence[float],
    price: float,
    *,
    lookback: int = 50,
) -> Dict[str, Any]:
    """Equilibrium = 50% of recent range; premium above, discount below."""
    n = len(highs)
    start = max(0, n - lookback)
    range_high = max(highs[start:n]) if n else price
    range_low = min(lows[start:n]) if n else price
    if range_high <= range_low:
        return {"zone": "equilibrium", "equilibrium": price, "range_high": range_high, "range_low": range_low}
    equilibrium = (range_high + range_low) / 2
    if price >= equilibrium + (range_high - equilibrium) * 0.5:
        zone = "premium"
    elif price <= equilibrium - (equilibrium - range_low) * 0.5:
        zone = "discount"
    elif price >= equilibrium:
        zone = "premium_edge"
    else:
        zone = "discount_edge"
    pct = (price - range_low) / (range_high - range_low) * 100
    return {
        "zone": zone,
        "equilibrium": round(equilibrium, 6),
        "range_high": range_high,
        "range_low": range_low,
        "position_pct": round(pct, 2),
        "lookback": lookback,
    }


def _annotate_zones(
    zones: List[Dict[str, Any]],
    price: float,
    *,
    kind: str,
    highs: Sequence[float],
    lows: Sequence[float],
) -> List[Dict[str, Any]]:
    annotated: List[Dict[str, Any]] = []
    for zone in zones:
        start = zone.get("formed_index", zone["index"]) + 1
        top, bottom = zone["top"], zone["bottom"]
        width = max(top - bottom, 1e-12)
        if zone["type"] == "bullish":
            penetration = top - min(lows[start:], default=top)
        else:
            penetration = max(highs[start:], default=bottom) - bottom
        fill = min(100.0, max(0.0, penetration / width * 100))
        status = {"mitigated": fill >= 100, "fill_pct": round(fill, 2),
                  "in_zone": fill < 100 and bottom <= price <= top}
        item = {**zone, **status, "kind": kind}
        annotated.append(item)
    return annotated


def _nearest_zone(zones: List[Dict[str, Any]], price: float, side: Side) -> Optional[Dict[str, Any]]:
    candidates = [z for z in zones if z.get("type") == side and not z.get("mitigated")]
    if not candidates:
        return None
    inside = [z for z in candidates if z["bottom"] <= price <= z["top"]]
    if inside:
        return inside[-1]
    if side == "bullish":
        below = [z for z in candidates if z["top"] <= price]
        if below:
            return max(below, key=lambda z: z["top"])
        return min(candidates, key=lambda z: abs(price - (z["top"] + z["bottom"]) / 2))
    above = [z for z in candidates if z["bottom"] >= price]
    if above:
        return min(above, key=lambda z: z["bottom"])
    return min(candidates, key=lambda z: abs(price - (z["top"] + z["bottom"]) / 2))


def generate_trade_signal(
    *,
    price: float,
    fvgs: List[Dict[str, Any]],
    order_blocks: List[Dict[str, Any]],
    structure_events: List[Dict[str, Any]],
    liquidity_sweeps: List[Dict[str, Any]],
    order_flow: Dict[str, Any],
    premium_discount: Dict[str, Any],
    swings: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Confluence scoring → BUY / SELL / WAIT."""
    bull_score = 0.0
    bear_score = 0.0
    reasons: List[str] = []

    last_structure = structure_events[-1] if structure_events else None
    if last_structure:
        if last_structure["direction"] == "bullish":
            bull_score += 2 if last_structure["type"] == "BOS" else 3
            reasons.append(f"{last_structure['type']} bullish at {last_structure['level']:.4g}")
        else:
            bear_score += 2 if last_structure["type"] == "BOS" else 3
            reasons.append(f"{last_structure['type']} bearish at {last_structure['level']:.4g}")

    last_sweep = liquidity_sweeps[-1] if liquidity_sweeps else None
    if last_sweep:
        if last_sweep["type"] == "bullish":
            bull_score += 2
            reasons.append("Sell-side liquidity sweep below lows")
        else:
            bear_score += 2
            reasons.append("Buy-side liquidity sweep above highs")

    of_bias = order_flow.get("bias")
    if of_bias == "bullish":
        bull_score += 1.5
        reasons.append("Order flow proxy bullish (net buying pressure)")
    elif of_bias == "bearish":
        bear_score += 1.5
        reasons.append("Order flow proxy bearish (net selling pressure)")

    if order_flow.get("absorption") == "selling_absorbed":
        bull_score += 1
        reasons.append("High-volume absorption of selling")
    elif order_flow.get("absorption") == "buying_absorbed":
        bear_score += 1
        reasons.append("High-volume absorption of buying")

    pd_zone = premium_discount.get("zone", "equilibrium")
    if pd_zone in ("discount", "discount_edge"):
        bull_score += 1
        reasons.append(f"Price in {pd_zone} — favorable for longs")
    elif pd_zone in ("premium", "premium_edge"):
        bear_score += 1
        reasons.append(f"Price in {pd_zone} — favorable for shorts")

    bull_ob = _nearest_zone(order_blocks, price, "bullish")
    bear_ob = _nearest_zone(order_blocks, price, "bearish")
    if bull_ob and bull_ob.get("in_zone"):
        bull_score += 2
        reasons.append("Price reacting at bullish order block")
    if bear_ob and bear_ob.get("in_zone"):
        bear_score += 2
        reasons.append("Price reacting at bearish order block")

    bull_fvg = _nearest_zone(fvgs, price, "bullish")
    bear_fvg = _nearest_zone(fvgs, price, "bearish")
    if bull_fvg and bull_fvg.get("in_zone"):
        bull_score += 1.5
        reasons.append("Inside bullish fair value gap")
    if bear_fvg and bear_fvg.get("in_zone"):
        bear_score += 1.5
        reasons.append("Inside bearish fair value gap")

    labeled = _label_swings(swings)
    if labeled:
        last_two = [s["structure"] for s in labeled[-2:]]
        if last_two == ["HH", "HL"] or last_two == ["HL", "HH"]:
            bull_score += 1
            reasons.append("Higher-high / higher-low structure")
        if last_two == ["LH", "LL"] or last_two == ["LL", "LH"]:
            bear_score += 1
            reasons.append("Lower-high / lower-low structure")

    threshold = 5.0
    if last_structure and last_structure["direction"] == "bullish" and bull_score >= threshold and bull_score > bear_score + 1.5:
        signal: Signal = "BUY"
        bias: Side | str = "bullish"
        confidence = min(95, int(50 + (bull_score - bear_score) * 8))
    elif last_structure and last_structure["direction"] == "bearish" and bear_score >= threshold and bear_score > bull_score + 1.5:
        signal = "SELL"
        bias = "bearish"
        confidence = min(95, int(50 + (bear_score - bull_score) * 8))
    else:
        signal = "WAIT"
        bias = "neutral"
        confidence = max(20, int(30 + abs(bull_score - bear_score) * 5))
        reasons.append("Insufficient confluence — wait for clearer setup")

    return {
        "signal": signal,
        "bias": bias,
        "confidence": confidence,
        "bull_score": round(bull_score, 2),
        "bear_score": round(bear_score, 2),
        "reasons": reasons[:8],
        "entry_zone": bull_ob if signal == "BUY" else bear_ob if signal == "SELL" else None,
    }


def smc_strategy_context(analysis: Dict[str, Any]) -> Dict[str, Any]:
    """Flatten SMC analysis for strategy_engine rule conditions."""
    conf = analysis.get("confluence") or {}
    pd = analysis.get("premium_discount") or {}
    of = analysis.get("order_flow") or {}
    fvgs = analysis.get("fair_value_gaps") or []
    obs = analysis.get("order_blocks") or []
    return {
        "smc_signal": analysis.get("signal", "WAIT"),
        "smc_bias": analysis.get("bias", "neutral"),
        "smc_confidence": float(analysis.get("confidence") or 0),
        "smc_bull_score": float(conf.get("bull_score") or 0),
        "smc_bear_score": float(conf.get("bear_score") or 0),
        "smc_in_bullish_fvg": int(any(z.get("type") == "bullish" and z.get("in_zone") for z in fvgs)),
        "smc_in_bearish_fvg": int(any(z.get("type") == "bearish" and z.get("in_zone") for z in fvgs)),
        "smc_in_bullish_ob": int(any(z.get("type") == "bullish" and z.get("in_zone") for z in obs)),
        "smc_in_bearish_ob": int(any(z.get("type") == "bearish" and z.get("in_zone") for z in obs)),
        "smc_premium_discount": pd.get("zone", "equilibrium"),
        "smc_order_flow_bias": of.get("bias", "neutral"),
    }


def recent_structure_events(analysis: Dict[str, Any], *, bars_back: int = 2) -> List[Dict[str, Any]]:
    """Events that formed on the most recent closed bars (for live alerts)."""
    n = int(analysis.get("candles_analyzed") or 0)
    cutoff = max(0, n - bars_back)
    events: List[Dict[str, Any]] = []
    for fvg in analysis.get("fair_value_gaps") or []:
        if int(fvg.get("index") or 0) >= cutoff:
            events.append({
                "kind": "FVG",
                "direction": fvg.get("type"),
                "top": fvg.get("top"),
                "bottom": fvg.get("bottom"),
                "time": fvg.get("formed_at") or fvg.get("time"),
                "index": fvg.get("index"),
            })
    for item in analysis.get("structure_events") or []:
        if int(item.get("index") or 0) >= cutoff and item.get("type") in ("BOS", "CHoCH"):
            events.append({
                "kind": item.get("type"),
                "direction": item.get("direction"),
                "level": item.get("level"),
                "time": item.get("time"),
                "index": item.get("index"),
            })
    return events


def analyze_smc(
    candles: List[Dict[str, Any]],
    *,
    swing_left: int = 2,
    swing_right: int = 2,
    min_fvg_pct: float = 0.02,
    of_window: int = 20,
    pd_lookback: int = 50,
    max_items: int = 30,
) -> Dict[str, Any]:
    """
    Full SMC pass on normalized OHLCV candles.
    Returns structure, zones, order-flow proxy, and a composite trade signal.
    """
    if len(candles) < 10:
        return {
            "candles_analyzed": len(candles),
            "error": "Need at least 10 candles for SMC analysis",
            "signal": "WAIT",
            "bias": "neutral",
            "confidence": 0,
        }

    times, opens, highs, lows, closes, volumes = _ohlc(candles)
    atr_series = atr(highs, lows, closes, 14)
    price = closes[-1]

    swings = find_swing_points(highs, lows, times, swing_left, swing_right)
    labeled_swings = _label_swings(swings)
    fvgs_raw = detect_fair_value_gaps(times, highs, lows, closes, min_gap_pct=min_fvg_pct, opens=opens)
    obs_raw = detect_order_blocks(times, opens, highs, lows, closes, atr_series)
    structure = detect_structure_events(times, highs, lows, closes, swings)
    sweeps = detect_liquidity_sweeps(times, highs, lows, closes, swings)
    order_flow = compute_order_flow(opens, highs, lows, closes, volumes, window=of_window)
    premium_discount = premium_discount_zone(highs, lows, price, lookback=pd_lookback)

    fvgs = _annotate_zones(fvgs_raw, price, kind="fvg", highs=highs, lows=lows)
    order_blocks = _annotate_zones(obs_raw, price, kind="order_block", highs=highs, lows=lows)

    trade = generate_trade_signal(
        price=price,
        fvgs=fvgs,
        order_blocks=order_blocks,
        structure_events=[e for e in structure if e["index"] >= len(candles) - 8],
        liquidity_sweeps=[e for e in sweeps if e["index"] >= len(candles) - 3],
        order_flow=order_flow,
        premium_discount=premium_discount,
        swings=labeled_swings,
    )

    active_fvgs = [z for z in fvgs if not z.get("mitigated")][-max_items:]
    active_obs = [z for z in order_blocks if not z.get("mitigated")][-max_items:]

    return {
        "candles_analyzed": len(candles),
        "last_price": price,
        "last_time": times[-1] if times else None,
        "atr": last_defined(atr_series),
        "swing_points": labeled_swings[-max_items:],
        "fair_value_gaps": active_fvgs,
        "order_blocks": active_obs,
        "structure_events": structure[-max_items:],
        "liquidity_sweeps": sweeps[-max_items:],
        "order_flow": order_flow,
        "premium_discount": premium_discount,
        "signal": trade["signal"],
        "bias": trade["bias"],
        "confidence": trade["confidence"],
        "confidence_kind": "heuristic_confluence_not_probability",
        "confluence": {
            "bull_score": trade["bull_score"],
            "bear_score": trade["bear_score"],
            "reasons": trade["reasons"],
            "entry_zone": trade.get("entry_zone"),
        },
    }
