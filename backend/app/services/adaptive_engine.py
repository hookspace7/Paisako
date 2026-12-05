"""
Adaptive Trading Engine — self-thinking signal system.

Pipeline: Market State Detection → Strategy Selection → Candle + Indicator Confirmation
          → Scoring (incl. psychological levels + daily bias) → Signal → Risk Adaptation

"Trend me breakout, range me reversal, volatility me survival"

New in v2:
- Psychological level detection (round numbers: 24000, 24100, 24200...)
- Opening Range Breakout (ORB) — first 15-min high/low
- Previous day high/low integration in adaptive engine
- Multi-timeframe daily bias (daily EMA/RSI boosts or penalises intraday signals)
- ATR-based risk levels snapped to nearest psychological level
- Suggested option strike per signal (CE/PE at meaningful level)
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence

from app.services.indicator_service import (
    ema, sma, rsi, bollinger, vwap_from_bars, volume_sma, atr,
    candle_body_ratio, last_defined, compute_indicator_snapshot,
)
from app.services.fno_rules import _psych_levels_raw, get_strike_interval, suggest_option_strike

# ---------------------------------------------------------------------------
# Market State Detection
# ---------------------------------------------------------------------------

MARKET_STATES = ("TRENDING", "SIDEWAYS", "VOLATILE")

# Thresholds (tuned for 5-minute index candles)
_EMA_GAP_TREND_THRESHOLD = 0.12        # |ema9-ema21| / price * 100 > this = trending
_EMA_CROSSOVER_WINDOW = 20             # bars to check for frequent crossovers
_EMA_CROSSOVER_MAX_FOR_TREND = 2       # max crossovers in window to still count as trending
_BB_WIDTH_VOLATILE_THRESHOLD = 1.8     # bb_width_pct > this = volatile
_ATR_SPIKE_MULTIPLIER = 1.6            # atr > avg_atr * this = volatile
_VWAP_PROXIMITY_PCT = 0.08             # within this % of VWAP = "near VWAP"


def _count_ema_crossovers(ema9_series: List[Optional[float]],
                          ema21_series: List[Optional[float]],
                          window: int = 20) -> int:
    """Count how many times EMA9 crosses EMA21 in last N bars."""
    n = min(len(ema9_series), len(ema21_series))
    start = max(0, n - window)
    crossovers = 0
    prev_above: Optional[bool] = None
    for i in range(start, n):
        e9, e21 = ema9_series[i], ema21_series[i]
        if e9 is None or e21 is None:
            continue
        above = e9 > e21
        if prev_above is not None and above != prev_above:
            crossovers += 1
        prev_above = above
    return crossovers


def _has_higher_highs_lower_lows(highs: Sequence[float], lows: Sequence[float],
                                  window: int = 10) -> Dict[str, bool]:
    """Check for HH/HL (bullish) or LH/LL (bearish) pattern in recent bars."""
    n = min(len(highs), len(lows))
    start = max(0, n - window)
    if n - start < 4:
        return {"hh_hl": False, "lh_ll": False}

    recent_highs = [highs[i] for i in range(start, n)]
    recent_lows = [lows[i] for i in range(start, n)]

    hh_count = sum(1 for i in range(1, len(recent_highs)) if recent_highs[i] > recent_highs[i - 1])
    ll_count = sum(1 for i in range(1, len(recent_lows)) if recent_lows[i] < recent_lows[i - 1])
    hl_count = sum(1 for i in range(1, len(recent_lows)) if recent_lows[i] > recent_lows[i - 1])
    lh_count = sum(1 for i in range(1, len(recent_highs)) if recent_highs[i] < recent_highs[i - 1])

    threshold = len(recent_highs) * 0.5

    return {
        "hh_hl": hh_count >= threshold and hl_count >= threshold,
        "lh_ll": ll_count >= threshold and lh_count >= threshold,
    }


def detect_market_state(candles: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Classify current market as TRENDING, SIDEWAYS, or VOLATILE.
    Expects 5-min intraday candles (at least 20 bars).
    """
    if len(candles) < 10:
        return {"state": "SIDEWAYS", "direction": None, "confidence": 30,
                "reasons": ["Insufficient data"]}

    closes = [float(c["close"]) for c in candles]
    highs = [float(c["high"]) for c in candles]
    lows = [float(c["low"]) for c in candles]
    opens = [float(c["open"]) for c in candles]
    volumes = [float(c.get("volume", 0)) for c in candles]

    snap = compute_indicator_snapshot(closes, highs, lows, volumes)

    ema9_series = ema(closes, 9)
    ema21_series = ema(closes, 21)

    ema_gap = snap.get("ema_gap_pct") or 0
    bb_width = snap.get("bb_width_pct") or 0
    atr_val = snap.get("atr") or 0
    vwap_val = snap.get("vwap")
    rsi_val = snap.get("rsi") or 50
    last_close = closes[-1]

    crossover_count = _count_ema_crossovers(ema9_series, ema21_series, _EMA_CROSSOVER_WINDOW)
    hh_ll = _has_higher_highs_lower_lows(highs, lows, 10)

    # Compute average ATR over longer window for spike detection
    atr_series = atr(highs, lows, closes, 14)
    defined_atrs = [v for v in atr_series if v is not None]
    avg_atr = sum(defined_atrs) / len(defined_atrs) if defined_atrs else atr_val

    reasons: List[str] = []
    scores = {"TRENDING": 0, "SIDEWAYS": 0, "VOLATILE": 0}

    # --- VOLATILE signals ---
    if bb_width > _BB_WIDTH_VOLATILE_THRESHOLD:
        scores["VOLATILE"] += 35
        reasons.append(f"BB width {bb_width:.2f}% exceeds volatility threshold")
    if avg_atr > 0 and atr_val > avg_atr * _ATR_SPIKE_MULTIPLIER:
        scores["VOLATILE"] += 30
        reasons.append(f"ATR spike: {atr_val:.1f} vs avg {avg_atr:.1f}")

    # Large candle bodies in recent bars
    body_ratios = candle_body_ratio(opens, highs, lows, closes)
    recent_bodies = body_ratios[-5:] if len(body_ratios) >= 5 else body_ratios
    avg_body = sum(recent_bodies) / len(recent_bodies) if recent_bodies else 0
    recent_ranges = [highs[i] - lows[i] for i in range(max(0, len(highs) - 5), len(highs))]
    avg_range = sum(recent_ranges) / len(recent_ranges) if recent_ranges else 0
    if last_close > 0 and avg_range / last_close > 0.005:
        scores["VOLATILE"] += 15
        reasons.append("Large recent candle ranges")

    # --- TRENDING signals ---
    if abs(ema_gap) > _EMA_GAP_TREND_THRESHOLD:
        scores["TRENDING"] += 30
        reasons.append(f"EMA gap {ema_gap:.3f}% — {'bullish' if ema_gap > 0 else 'bearish'} trend")

    if crossover_count <= _EMA_CROSSOVER_MAX_FOR_TREND:
        scores["TRENDING"] += 15
        reasons.append(f"Only {crossover_count} EMA crossovers — steady trend")
    else:
        scores["SIDEWAYS"] += 20
        reasons.append(f"{crossover_count} EMA crossovers — choppy")

    if vwap_val and last_close > 0:
        vwap_dist = abs(last_close - vwap_val) / last_close * 100
        if vwap_dist > _VWAP_PROXIMITY_PCT * 2:
            scores["TRENDING"] += 15
            reasons.append(f"Price {'above' if last_close > vwap_val else 'below'} VWAP by {vwap_dist:.2f}%")
        elif vwap_dist < _VWAP_PROXIMITY_PCT:
            scores["SIDEWAYS"] += 15
            reasons.append(f"Price near VWAP ({vwap_dist:.2f}%)")

    if hh_ll["hh_hl"]:
        scores["TRENDING"] += 20
        reasons.append("Higher highs + higher lows pattern")
    elif hh_ll["lh_ll"]:
        scores["TRENDING"] += 20
        reasons.append("Lower highs + lower lows pattern")
    else:
        scores["SIDEWAYS"] += 10

    # --- SIDEWAYS default ---
    if abs(ema_gap) < _EMA_GAP_TREND_THRESHOLD * 0.5:
        scores["SIDEWAYS"] += 20
        reasons.append("Tight EMA gap — range-bound")

    # Determine winner
    state = max(scores, key=scores.get)  # type: ignore
    total = sum(scores.values()) or 1
    confidence = int(min(95, (scores[state] / total) * 100))

    direction = None
    if state == "TRENDING":
        if ema_gap > 0 and (hh_ll["hh_hl"] or rsi_val > 50):
            direction = "bullish"
        elif ema_gap < 0 and (hh_ll["lh_ll"] or rsi_val < 50):
            direction = "bearish"
        else:
            direction = "bullish" if ema_gap > 0 else "bearish"

    return {
        "state": state,
        "direction": direction,
        "confidence": confidence,
        "reasons": [r for r in reasons if any(k in r.lower() for k in [state.lower(), "ema", "vwap", "bb", "atr", "higher", "lower", "candle", "crossover", "range", "spike", "tight"])],
        "indicators": {
            "ema_gap_pct": round(ema_gap, 3) if ema_gap else None,
            "bb_width_pct": round(bb_width, 2) if bb_width else None,
            "atr": round(atr_val, 2) if atr_val else None,
            "rsi": round(rsi_val, 1) if rsi_val else None,
            "crossover_count": crossover_count,
        },
    }


# ---------------------------------------------------------------------------
# Psychological Levels (round-number S/R)
# ---------------------------------------------------------------------------

def _get_psych_levels(spot: float, strike_interval: float) -> Dict[str, Any]:
    """Compute psychological round-number levels. Pure math wrapper."""
    if strike_interval <= 0:
        strike_interval = 50.0
    return _psych_levels_raw(spot, strike_interval)


# ---------------------------------------------------------------------------
# Opening Range Breakout (ORB) — first 15-minute high/low
# ---------------------------------------------------------------------------

def _compute_orb(candles: List[Dict]) -> Dict[str, float]:
    """First 15 min (first 3 bars of 5-min) defines the opening range."""
    if len(candles) < 3:
        return {"orb_high": 0.0, "orb_low": 0.0, "orb_open": 0.0, "valid": False}
    orb_bars = candles[:3]  # 9:15, 9:20, 9:25 candles
    return {
        "orb_high": max(float(c["high"]) for c in orb_bars),
        "orb_low": min(float(c["low"]) for c in orb_bars),
        "orb_open": float(orb_bars[0]["open"]),
        "valid": True,
    }


# ---------------------------------------------------------------------------
# Multi-Timeframe Daily Bias
# ---------------------------------------------------------------------------

def _analyze_daily_bias(daily_candles: List[Dict]) -> Dict[str, Any]:
    """
    Determine macro directional bias from daily candles.
    Returns bias (bullish/bearish/neutral), strength 0-100, and reasoning.
    """
    if not daily_candles or len(daily_candles) < 5:
        return {"bias": "neutral", "strength": 0, "reason": "Insufficient daily data",
                "prev_day_high": 0.0, "prev_day_low": 0.0, "prev_day_close": 0.0}

    closes = [float(c["close"]) for c in daily_candles]
    highs = [float(c["high"]) for c in daily_candles]
    lows = [float(c["low"]) for c in daily_candles]

    ema9_d = ema(closes, min(9, len(closes)))
    ema21_d = ema(closes, min(21, len(closes)))
    rsi_daily = rsi(closes, min(14, len(closes)))

    e9 = last_defined(ema9_d)
    e21 = last_defined(ema21_d)
    rsi_val = last_defined(rsi_daily) or 50.0

    # Prev day levels (for scoring and ORB context)
    prev = daily_candles[-2] if len(daily_candles) >= 2 else daily_candles[-1]
    pdh = float(prev.get("high", 0))
    pdl = float(prev.get("low", 0))
    pdc = float(prev.get("close", 0))
    last_close = closes[-1]

    # 5-day trend check
    last5 = closes[-5:]
    up5 = sum(1 for i in range(1, len(last5)) if last5[i] > last5[i - 1])
    dn5 = sum(1 for i in range(1, len(last5)) if last5[i] < last5[i - 1])

    # Higher highs / higher lows on daily
    hh_hl = _has_higher_highs_lower_lows(highs, lows, 5)

    bias = "neutral"
    strength = 0
    reasons: List[str] = []

    if e9 and e21:
        if e9 > e21:
            bias = "bullish"
            strength += 40
            reasons.append(f"Daily EMA9 > EMA21 — macro bullish")
        else:
            bias = "bearish"
            strength += 40
            reasons.append(f"Daily EMA9 < EMA21 — macro bearish")

    if rsi_val > 60:
        if bias == "bullish":
            strength += 20
        reasons.append(f"Daily RSI {rsi_val:.0f} (momentum)")
    elif rsi_val < 40:
        if bias == "bearish":
            strength += 20
        reasons.append(f"Daily RSI {rsi_val:.0f} (weakness)")

    if up5 >= 3:
        if bias == "bullish":
            strength += 20
        reasons.append(f"5-day uptrend ({up5}/4 green days)")
    elif dn5 >= 3:
        if bias == "bearish":
            strength += 20
        reasons.append(f"5-day downtrend ({dn5}/4 red days)")

    if hh_hl["hh_hl"] and bias == "bullish":
        strength += 20
        reasons.append("Higher highs + higher lows on daily")
    elif hh_hl["lh_ll"] and bias == "bearish":
        strength += 20
        reasons.append("Lower highs + lower lows on daily")

    # Prev day level context
    if pdh > 0 and last_close > pdh:
        strength += 15
        reasons.append(f"Above prev day high {pdh:.0f}")
    elif pdl > 0 and last_close < pdl:
        strength += 15
        reasons.append(f"Below prev day low {pdl:.0f}")

    return {
        "bias": bias,
        "strength": min(100, strength),
        "reason": " | ".join(reasons[:3]),
        "rsi_daily": round(rsi_val, 1),
        "prev_day_high": round(pdh, 2),
        "prev_day_low": round(pdl, 2),
        "prev_day_close": round(pdc, 2),
    }


# ---------------------------------------------------------------------------
# Strategy Auto-Selection
# ---------------------------------------------------------------------------

STRATEGY_MAP = {
    "TRENDING": [
        {"id": "breakout", "name": "Breakout", "description": "Price breaks above resistance with volume"},
        {"id": "vwap_trend", "name": "VWAP Trend", "description": "Price trending along VWAP with momentum"},
        {"id": "momentum", "name": "Momentum Candle", "description": "Strong directional candles (marubozu/engulfing)"},
    ],
    "SIDEWAYS": [
        {"id": "reversal", "name": "Reversal", "description": "Reversal at support/resistance with confirmation"},
        {"id": "bollinger_bounce", "name": "Bollinger Bounce", "description": "Price bouncing from Bollinger band"},
        {"id": "sr_bounce", "name": "S/R Bounce", "description": "Support/resistance level bounce"},
    ],
    "VOLATILE": [
        {"id": "avoid", "name": "Avoid Trading", "description": "Market too volatile — preserve capital"},
        {"id": "scalp_only", "name": "Quick Scalp", "description": "Very quick in-out with tight SL"},
    ],
}


def select_strategies(market_state: str) -> List[Dict[str, str]]:
    return STRATEGY_MAP.get(market_state, STRATEGY_MAP["SIDEWAYS"])


# ---------------------------------------------------------------------------
# Candle Pattern Detection (for scoring)
# ---------------------------------------------------------------------------

def _detect_candle_pattern(candles: List[Dict], idx: int = -1) -> Dict[str, Any]:
    """Detect candle pattern at given index."""
    if not candles or abs(idx) > len(candles):
        return {"pattern": None, "strength": 0, "type": None}

    c = candles[idx]
    o, h, l, cl = float(c["open"]), float(c["high"]), float(c["low"]), float(c["close"])
    body = abs(cl - o)
    rng = h - l
    if rng <= 0:
        return {"pattern": None, "strength": 0, "type": None}

    body_ratio = body / rng
    is_bullish = cl > o

    # Marubozu — very strong directional
    if body_ratio > 0.85:
        return {
            "pattern": "marubozu",
            "strength": 25,
            "type": "bullish" if is_bullish else "bearish",
        }

    # Engulfing
    if len(candles) >= abs(idx) + 1 and abs(idx) < len(candles):
        prev = candles[idx - 1] if idx == -1 else candles[idx - 1]
        po, pc = float(prev["open"]), float(prev["close"])
        if is_bullish and pc < po and cl > po and o < pc:
            return {"pattern": "bullish_engulfing", "strength": 22, "type": "bullish"}
        if not is_bullish and pc > po and cl < po and o > pc:
            return {"pattern": "bearish_engulfing", "strength": 22, "type": "bearish"}

    # Hammer (bullish reversal)
    lower_wick = min(o, cl) - l
    upper_wick = h - max(o, cl)
    if lower_wick > body * 2 and upper_wick < body * 0.5:
        return {"pattern": "hammer", "strength": 18, "type": "bullish"}

    # Shooting star (bearish reversal)
    if upper_wick > body * 2 and lower_wick < body * 0.5:
        return {"pattern": "shooting_star", "strength": 18, "type": "bearish"}

    # Doji
    if body_ratio < 0.1:
        return {"pattern": "doji", "strength": 8, "type": "neutral"}

    # Generic strong candle
    if body_ratio > 0.6:
        return {
            "pattern": "strong_candle",
            "strength": 15,
            "type": "bullish" if is_bullish else "bearish",
        }

    return {"pattern": None, "strength": 5, "type": None}


# ---------------------------------------------------------------------------
# Scoring Engine
# ---------------------------------------------------------------------------

def _score_market_state_match(signal_direction: str, market_state: Dict) -> int:
    """Score 0-30: how well does the signal align with market state?"""
    state = market_state["state"]
    direction = market_state.get("direction")

    if state == "VOLATILE":
        return 5  # Signals in volatile market get low state score

    if state == "TRENDING":
        if direction == "bullish" and signal_direction in ("CALL", "BUY CE", "bullish"):
            return 28
        if direction == "bearish" and signal_direction in ("PUT", "BUY PE", "bearish"):
            return 28
        return 10  # Counter-trend

    # SIDEWAYS — reversal signals score well
    return 20


def _score_candle_strength(candle_info: Dict) -> int:
    """Score 0-25 based on candle pattern strength."""
    return min(25, candle_info.get("strength", 5))


def _score_indicator_confirmation(snap: Dict, signal_direction: str) -> int:
    """Score 0-25 based on indicator alignment. Gives partial credit too."""
    score = 0
    rsi_val = snap.get("rsi") or 50
    ema9 = snap.get("ema9")
    ema21 = snap.get("ema21")
    vwap = snap.get("vwap")
    last_close = snap.get("last_close", 0)
    vol = snap.get("last_volume") or 0
    vol_avg = snap.get("volume_avg") or 0

    is_bullish = signal_direction in ("CALL", "BUY CE", "bullish")

    if is_bullish:
        if rsi_val > 55:
            score += 7
        elif rsi_val > 45:
            score += 3  # neutral RSI = partial credit
        if ema9 and ema21 and ema9 > ema21:
            score += 7
        elif ema9 and ema21 and abs(ema9 - ema21) / max(ema9, 1) < 0.001:
            score += 3  # very close EMAs = partial
        if vwap and last_close > vwap:
            score += 6
        elif vwap and abs(last_close - vwap) / max(last_close, 1) < 0.001:
            score += 2  # near VWAP
    else:
        if rsi_val < 45:
            score += 7
        elif rsi_val < 55:
            score += 3
        if ema9 and ema21 and ema9 < ema21:
            score += 7
        elif ema9 and ema21 and abs(ema9 - ema21) / max(ema9, 1) < 0.001:
            score += 3
        if vwap and last_close < vwap:
            score += 6
        elif vwap and abs(last_close - vwap) / max(last_close, 1) < 0.001:
            score += 2

    if vol_avg > 0 and vol > vol_avg * 1.2:
        score += 5
    elif vol_avg > 0 and vol > vol_avg * 0.8:
        score += 2  # decent volume

    return min(25, score)


def _score_level_accuracy(snap: Dict, entry: float, candles: List[Dict]) -> int:
    """Score 0-20 based on proximity to key levels (S/R, VWAP, BB bands)."""
    score = 0
    if entry <= 0:
        return 0

    vwap = snap.get("vwap")
    bb_upper = snap.get("bb_upper")
    bb_lower = snap.get("bb_lower")

    if vwap:
        dist = abs(entry - vwap) / entry
        if dist < 0.002:
            score += 8
        elif dist < 0.005:
            score += 4

    if bb_upper:
        dist = abs(entry - bb_upper) / entry
        if dist < 0.003:
            score += 6
        elif dist < 0.008:
            score += 3
    if bb_lower:
        dist = abs(entry - bb_lower) / entry
        if dist < 0.003:
            score += 6
        elif dist < 0.008:
            score += 3

    prev_high = snap.get("previous_high", 0)
    prev_low = snap.get("previous_low", 0)
    if prev_high:
        dist = abs(entry - prev_high) / entry
        if dist < 0.003:
            score += 6
        elif dist < 0.008:
            score += 3
    if prev_low:
        dist = abs(entry - prev_low) / entry
        if dist < 0.003:
            score += 6
        elif dist < 0.008:
            score += 3

    return min(20, score)


def _score_daily_bias_alignment(signal_direction: str, daily_bias: Optional[Dict]) -> int:
    """Score 0-15 based on whether the signal aligns with the daily macro trend."""
    if not daily_bias or daily_bias.get("bias") == "neutral":
        return 5  # neutral — no penalty, small baseline

    bias = daily_bias["bias"]
    strength = daily_bias.get("strength", 0)
    is_bullish = signal_direction in ("CALL", "BUY CE", "bullish")

    aligned = (is_bullish and bias == "bullish") or (not is_bullish and bias == "bearish")
    if aligned:
        # Scale up to 15 based on strength
        return min(15, int(5 + strength * 0.10))
    else:
        # Counter-trend penalty
        return max(0, int(5 - strength * 0.05))


def _score_psych_level_proximity(entry: float, psych: Optional[Dict]) -> int:
    """Score 0-10: is the entry near a key psychological level?"""
    if not psych or entry <= 0:
        return 0

    score = 0
    minor_above = psych.get("minor_above", 0)
    minor_below = psych.get("minor_below", 0)
    major_above = psych.get("major_above", 0)
    major_below = psych.get("major_below", 0)

    for level in [minor_above, minor_below, major_above, major_below]:
        if level <= 0:
            continue
        dist_pct = abs(entry - level) / entry * 100
        if dist_pct < 0.1:    # within 0.1% of a round level — very significant
            score += 10
            break
        elif dist_pct < 0.3:
            score += 5
            break

    return min(10, score)


def score_signal(
    signal_direction: str,
    entry: float,
    market_state: Dict,
    candle_info: Dict,
    indicator_snapshot: Dict,
    candles: List[Dict],
    daily_bias: Optional[Dict] = None,
    psych: Optional[Dict] = None,
) -> Dict[str, Any]:
    """Compute 0-100 score for a signal (now includes daily bias and psych level components)."""
    ms = _score_market_state_match(signal_direction, market_state)
    cs = _score_candle_strength(candle_info)
    ic = _score_indicator_confirmation(indicator_snapshot, signal_direction)
    la = _score_level_accuracy(indicator_snapshot, entry, candles)
    db = _score_daily_bias_alignment(signal_direction, daily_bias)
    pl = _score_psych_level_proximity(entry, psych)

    # Keep max at 100; redistribute weights slightly
    total = min(100, ms + cs + ic + la + db + pl)

    if total >= 75:
        confidence = "HIGH"
    elif total >= 55:
        confidence = "MEDIUM"
    else:
        confidence = "LOW"

    return {
        "score": total,
        "confidence": confidence,
        "breakdown": {
            "market_state": ms,
            "candle": cs,
            "indicator": ic,
            "level": la,
            "daily_bias": db,
            "psych_level": pl,
        },
    }


# ---------------------------------------------------------------------------
# Risk Adaptation
# ---------------------------------------------------------------------------

def adapt_risk(market_state: str, entry: float, direction: str) -> Dict[str, Any]:
    """Basic percentage-based risk. Kept for backward compat; adapt_risk_advanced preferred."""
    if market_state == "TRENDING":
        sl_pts = entry * 0.004
        t1_pts = entry * 0.006
        t2_pts = entry * 0.012
        rr = "1:2 to 1:3"
    elif market_state == "SIDEWAYS":
        sl_pts = entry * 0.003
        t1_pts = entry * 0.003
        t2_pts = entry * 0.005
        rr = "1:1"
    else:
        sl_pts = entry * 0.002
        t1_pts = entry * 0.002
        t2_pts = entry * 0.003
        rr = "1:1 (scalp)"

    is_call = direction in ("CALL", "BUY CE", "bullish")
    return {
        "stop_loss": round(entry - sl_pts if is_call else entry + sl_pts, 2),
        "target_1": round(entry + t1_pts if is_call else entry - t1_pts, 2),
        "target_2": round(entry + t2_pts if is_call else entry - t2_pts, 2),
        "target_rr": rr,
        "sl_points": round(sl_pts, 2),
        "t1_points": round(t1_pts, 2),
        "position_advice": "Full size" if market_state == "TRENDING" else
                          "Reduced size" if market_state == "SIDEWAYS" else
                          "Minimal or skip",
    }


def adapt_risk_advanced(
    market_state: str,
    entry: float,
    direction: str,
    psych: Optional[Dict] = None,
    atr_val: float = 0,
    daily_bias: Optional[Dict] = None,
) -> Dict[str, Any]:
    """
    Advanced risk management for F&O index trading.

    SL: ATR-based (or %-based fallback), then snapped toward nearest psych level.
    T1: Next minor psychological level (e.g. 24100 for bullish call from 24050).
    T2: Next major psychological level (e.g. 24200 or 24500).
    """
    is_call = direction in ("CALL", "BUY CE", "bullish")

    # Step 1: compute base SL distance using ATR or percentage
    if atr_val > 0:
        if market_state == "TRENDING":
            sl_dist = atr_val * 0.6
        elif market_state == "SIDEWAYS":
            sl_dist = atr_val * 0.4
        else:
            sl_dist = atr_val * 0.3
    else:
        pct = 0.004 if market_state == "TRENDING" else 0.003 if market_state == "SIDEWAYS" else 0.002
        sl_dist = entry * pct

    raw_sl = entry - sl_dist if is_call else entry + sl_dist

    # Step 2: snap SL to the nearest psych level if it's reasonably close
    sl = raw_sl
    if psych:
        minor_below = psych.get("minor_below", 0)
        minor_above = psych.get("minor_above", 0)
        if is_call and minor_below > 0:
            # SL should be below a round number for clean invalidation
            candidate = minor_below - (entry * 0.0005)  # just below the level
            if abs(candidate - raw_sl) / entry < 0.006:  # within 0.6% — reasonable snap
                sl = round(candidate, 2)
        elif not is_call and minor_above > 0:
            candidate = minor_above + (entry * 0.0005)
            if abs(candidate - raw_sl) / entry < 0.006:
                sl = round(candidate, 2)

    sl = round(sl, 2)
    sl_dist_actual = abs(entry - sl)

    # Step 3: targets using psychological levels where available
    if psych:
        if is_call:
            t1_raw = psych.get("minor_above", entry + sl_dist_actual * 1.2)
            t2_raw = psych.get("major_above", entry + sl_dist_actual * 2.5)
        else:
            t1_raw = psych.get("minor_below", entry - sl_dist_actual * 1.2)
            t2_raw = psych.get("major_below", entry - sl_dist_actual * 2.5)
    else:
        if market_state == "TRENDING":
            t1_raw = entry + sl_dist_actual * 1.5 if is_call else entry - sl_dist_actual * 1.5
            t2_raw = entry + sl_dist_actual * 3.0 if is_call else entry - sl_dist_actual * 3.0
        elif market_state == "SIDEWAYS":
            t1_raw = entry + sl_dist_actual * 1.0 if is_call else entry - sl_dist_actual * 1.0
            t2_raw = entry + sl_dist_actual * 1.8 if is_call else entry - sl_dist_actual * 1.8
        else:
            t1_raw = entry + sl_dist_actual * 0.8 if is_call else entry - sl_dist_actual * 0.8
            t2_raw = entry + sl_dist_actual * 1.2 if is_call else entry - sl_dist_actual * 1.2

    t1 = round(t1_raw, 2)
    t2 = round(t2_raw, 2)

    # R:R
    t2_dist = abs(t2 - entry)
    rr_ratio = round(t2_dist / sl_dist_actual, 1) if sl_dist_actual > 0 else 1.0
    rr = f"1:{rr_ratio}"

    # Daily bias: if macro is aligned with signal, go full size
    macro_aligned = (
        daily_bias and
        ((is_call and daily_bias.get("bias") == "bullish") or
         (not is_call and daily_bias.get("bias") == "bearish"))
    )

    if market_state == "TRENDING":
        advice = "Full size" if macro_aligned else "Reduced size (macro unconfirmed)"
    elif market_state == "SIDEWAYS":
        advice = "Half size — range trade"
    else:
        advice = "Minimal or skip — high volatility"

    return {
        "stop_loss": sl,
        "target_1": t1,
        "target_2": t2,
        "target_rr": rr,
        "sl_points": round(sl_dist_actual, 2),
        "t1_points": round(abs(t1 - entry), 2),
        "position_advice": advice,
        "macro_aligned": macro_aligned or False,
    }


# ---------------------------------------------------------------------------
# Strategy Confirmation Logic
# ---------------------------------------------------------------------------

def _check_breakout(snap: Dict, candles: List[Dict], daily_candles: List[Dict]) -> Optional[Dict]:
    """Check for breakout signal — relaxed: only needs price above/below key level."""
    if len(candles) < 3:
        return None
    last = candles[-1]
    cl = float(last["close"])
    prev_high = snap.get("previous_high", 0)
    prev_low = snap.get("previous_low", float("inf"))
    rsi_val = snap.get("rsi") or 50
    vol = snap.get("last_volume") or 0
    vol_avg = snap.get("volume_avg") or 1
    candle = _detect_candle_pattern(candles)

    reasons = []

    # Bullish breakout — only need price > prev high
    if cl > prev_high:
        reasons.append(f"Price {cl:.1f} above session high {prev_high:.1f}")
        if rsi_val > 50:
            reasons.append(f"RSI {rsi_val:.0f} supports momentum")
        if vol > vol_avg * 1.1:
            reasons.append(f"Volume {vol / vol_avg:.1f}x above avg")
        if candle.get("type") == "bullish":
            reasons.append(f"Bullish candle ({candle.get('pattern', 'strong')})")
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "breakout",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }

    # Bearish breakdown
    if cl < prev_low:
        reasons.append(f"Price {cl:.1f} below session low {prev_low:.1f}")
        if rsi_val < 50:
            reasons.append(f"RSI {rsi_val:.0f} supports weakness")
        if vol > vol_avg * 1.1:
            reasons.append(f"Volume {vol / vol_avg:.1f}x above avg")
        if candle.get("type") == "bearish":
            reasons.append(f"Bearish candle ({candle.get('pattern', 'strong')})")
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "breakout",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }
    return None


def _check_vwap_trend(snap: Dict, candles: List[Dict]) -> Optional[Dict]:
    """VWAP trend — relaxed: needs price on one side of VWAP, EMA alignment is bonus."""
    if len(candles) < 3:
        return None
    cl = float(candles[-1]["close"])
    vwap = snap.get("vwap")
    ema9 = snap.get("ema9")
    ema21 = snap.get("ema21")
    if not vwap:
        return None

    candle = _detect_candle_pattern(candles)
    vwap_dist = abs(cl - vwap) / cl * 100 if cl > 0 else 0

    # Need meaningful distance from VWAP (at least 0.05%)
    if vwap_dist < 0.04:
        return None

    reasons = []

    if cl > vwap:
        reasons.append(f"Price {vwap_dist:.2f}% above VWAP {vwap:.1f}")
        if ema9 and ema21 and ema9 > ema21:
            reasons.append("EMA9 > EMA21 confirms trend")
        elif ema9 and ema21:
            reasons.append("EMA alignment mixed — lower confidence")
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "vwap_trend",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }
    else:
        reasons.append(f"Price {vwap_dist:.2f}% below VWAP {vwap:.1f}")
        if ema9 and ema21 and ema9 < ema21:
            reasons.append("EMA9 < EMA21 confirms trend")
        elif ema9 and ema21:
            reasons.append("EMA alignment mixed — lower confidence")
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "vwap_trend",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }


def _check_reversal(snap: Dict, candles: List[Dict]) -> Optional[Dict]:
    """Reversal signal — relaxed: needs price near S/R + RSI leaning, any candle ok."""
    if len(candles) < 3:
        return None
    cl = float(candles[-1]["close"])
    rsi_val = snap.get("rsi") or 50
    bb_lower = snap.get("bb_lower")
    bb_upper = snap.get("bb_upper")
    prev_low = snap.get("previous_low", 0)
    prev_high = snap.get("previous_high", float("inf"))
    candle = _detect_candle_pattern(candles)

    reasons = []

    # Bullish reversal near support — relaxed RSI to < 45, wider proximity
    near_support = (bb_lower and cl <= bb_lower * 1.005) or (cl <= prev_low * 1.005)
    if near_support and rsi_val < 45:
        reasons.append(f"Near support zone, RSI {rsi_val:.0f}")
        if bb_lower and cl <= bb_lower * 1.005:
            reasons.append(f"At lower Bollinger {bb_lower:.1f}")
        if candle.get("pattern"):
            reasons.append(f"Candle: {candle['pattern']}")
        if rsi_val < 30:
            reasons.append("Deeply oversold")
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "reversal",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }

    # Bearish reversal near resistance — relaxed RSI to > 55
    near_resistance = (bb_upper and cl >= bb_upper * 0.995) or (cl >= prev_high * 0.995)
    if near_resistance and rsi_val > 55:
        reasons.append(f"Near resistance zone, RSI {rsi_val:.0f}")
        if bb_upper and cl >= bb_upper * 0.995:
            reasons.append(f"At upper Bollinger {bb_upper:.1f}")
        if candle.get("pattern"):
            reasons.append(f"Candle: {candle['pattern']}")
        if rsi_val > 70:
            reasons.append("Deeply overbought")
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "reversal",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }
    return None


def _check_bollinger_bounce(snap: Dict, candles: List[Dict]) -> Optional[Dict]:
    """Bollinger band touch/proximity — relaxed: wider band proximity."""
    if len(candles) < 3:
        return None
    cl = float(candles[-1]["close"])
    bb_lower = snap.get("bb_lower")
    bb_upper = snap.get("bb_upper")
    rsi_val = snap.get("rsi") or 50
    candle = _detect_candle_pattern(candles)

    if bb_lower and cl <= bb_lower * 1.003 and rsi_val < 48:
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "bollinger_bounce",
            "reason": f"Price near lower BB {bb_lower:.1f}, RSI {rsi_val:.0f} — bounce potential",
            "candle_info": candle,
        }
    if bb_upper and cl >= bb_upper * 0.997 and rsi_val > 52:
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "bollinger_bounce",
            "reason": f"Price near upper BB {bb_upper:.1f}, RSI {rsi_val:.0f} — rejection potential",
            "candle_info": candle,
        }
    return None


def _check_momentum(snap: Dict, candles: List[Dict]) -> Optional[Dict]:
    """Momentum candle — relaxed: any directional candle with strength >= 8."""
    if len(candles) < 3:
        return None
    candle = _detect_candle_pattern(candles)
    if candle.get("strength", 0) < 8:
        return None

    cl = float(candles[-1]["close"])
    vol = snap.get("last_volume") or 0
    vol_avg = snap.get("volume_avg") or 1
    rsi_val = snap.get("rsi") or 50

    reasons = [f"Strong {candle.get('pattern', 'directional')} candle"]
    if vol_avg > 0 and vol > vol_avg * 1.1:
        reasons.append(f"Volume {vol / vol_avg:.1f}x avg")
    if candle["type"] == "bullish" and rsi_val > 50:
        reasons.append(f"RSI {rsi_val:.0f} supports upside")
    elif candle["type"] == "bearish" and rsi_val < 50:
        reasons.append(f"RSI {rsi_val:.0f} supports downside")

    if candle["type"] not in ("bullish", "bearish"):
        return None

    direction = "CALL" if candle["type"] == "bullish" else "PUT"
    return {
        "direction": direction,
        "entry": cl,
        "strategy": "momentum",
        "reason": " | ".join(reasons),
        "candle_info": candle,
    }


def _check_ema_directional(snap: Dict, candles: List[Dict]) -> Optional[Dict]:
    """EMA directional bias — any EMA alignment + RSI leaning = signal."""
    if len(candles) < 5:
        return None
    ema9 = snap.get("ema9")
    ema21 = snap.get("ema21")
    rsi_val = snap.get("rsi") or 50
    cl = float(candles[-1]["close"])
    if not ema9 or not ema21:
        return None

    candle = _detect_candle_pattern(candles)
    reasons = []

    # Bullish: EMA9 > EMA21, RSI > 40 (looser)
    if ema9 > ema21 and rsi_val > 40:
        reasons.append(f"EMA9 > EMA21, RSI {rsi_val:.0f} supports")
        if cl > ema9:
            reasons.append("Price above EMA9")
        if candle.get("type") == "bullish":
            reasons.append(f"{candle.get('pattern', 'bullish')} candle")
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "ema_trend",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }

    # Bearish: EMA9 < EMA21, RSI < 60 (looser)
    if ema9 < ema21 and rsi_val < 60:
        reasons.append(f"EMA9 < EMA21, RSI {rsi_val:.0f} supports")
        if cl < ema9:
            reasons.append("Price below EMA9")
        if candle.get("type") == "bearish":
            reasons.append(f"{candle.get('pattern', 'bearish')} candle")
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "ema_trend",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }
    return None


def _check_trend_shift(snap: Dict, candles: List[Dict]) -> Optional[Dict]:
    """Trend shift — EMA9 just crossed EMA21, RSI confirms. High sensitivity."""
    if len(candles) < 8:
        return None
    closes = [float(c["close"]) for c in candles]
    ema9_series = ema(closes, 9)
    ema21_series = ema(closes, 21)
    if len(ema9_series) < 3 or len(ema21_series) < 3:
        return None

    # Check last 2 bars for fresh crossover
    e9_curr = ema9_series[-1]
    e9_prev = ema9_series[-2]
    e21_curr = ema21_series[-1]
    e21_prev = ema21_series[-2]
    if e9_curr is None or e9_prev is None or e21_curr is None or e21_prev is None:
        return None

    cl = float(candles[-1]["close"])
    rsi_val = snap.get("rsi") or 50
    candle = _detect_candle_pattern(candles)

    # Bullish crossover: EMA9 was <= EMA21, now > EMA21
    if e9_prev <= e21_prev and e9_curr > e21_curr and rsi_val > 45:
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "trend_shift",
            "reason": f"EMA9 crossed above EMA21 — trend shift bullish, RSI {rsi_val:.0f}",
            "candle_info": candle,
        }

    # Bearish crossover: EMA9 was >= EMA21, now < EMA21
    if e9_prev >= e21_prev and e9_curr < e21_curr and rsi_val < 55:
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "trend_shift",
            "reason": f"EMA9 crossed below EMA21 — trend shift bearish, RSI {rsi_val:.0f}",
            "candle_info": candle,
        }
    return None


def _check_indicator_confirm(snap: Dict, candles: List[Dict]) -> Optional[Dict]:
    """Any single strong indicator confirmation = signal. Fallback for edge cases."""
    if len(candles) < 3:
        return None
    cl = float(candles[-1]["close"])
    rsi_val = snap.get("rsi") or 50
    vwap = snap.get("vwap")
    ema9 = snap.get("ema9")
    ema21 = snap.get("ema21")
    candle = _detect_candle_pattern(candles)

    # Strong RSI extreme + candle confirmation
    if rsi_val < 30 and candle.get("type") == "bullish":
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "indicator_confirm",
            "reason": f"Oversold RSI {rsi_val:.0f} + bullish candle — bounce potential",
            "candle_info": candle,
        }
    if rsi_val > 70 and candle.get("type") == "bearish":
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "indicator_confirm",
            "reason": f"Overbought RSI {rsi_val:.0f} + bearish candle — rejection potential",
            "candle_info": candle,
        }

    # VWAP + EMA alignment (price and momentum aligned)
    if vwap and ema9 and ema21:
        if cl > vwap and ema9 > ema21 and rsi_val > 52:
            return {
                "direction": "CALL",
                "entry": cl,
                "strategy": "indicator_confirm",
                "reason": f"Above VWAP, EMA bullish, RSI {rsi_val:.0f}",
                "candle_info": candle,
            }
        if cl < vwap and ema9 < ema21 and rsi_val < 48:
            return {
                "direction": "PUT",
                "entry": cl,
                "strategy": "indicator_confirm",
                "reason": f"Below VWAP, EMA bearish, RSI {rsi_val:.0f}",
                "candle_info": candle,
            }
    return None


def _check_orb_breakout(snap: Dict, candles: List[Dict], orb: Dict) -> Optional[Dict]:
    """Opening Range Breakout — price breaks the first 15-min high/low with confirmation."""
    if not orb.get("valid") or len(candles) < 5:
        return None

    orb_high = orb["orb_high"]
    orb_low = orb["orb_low"]
    if orb_high <= 0 or orb_low <= 0:
        return None

    cl = float(candles[-1]["close"])
    prev_cl = float(candles[-2]["close"]) if len(candles) >= 2 else cl
    vol = snap.get("last_volume") or 0
    vol_avg = snap.get("volume_avg") or 1
    rsi_val = snap.get("rsi") or 50
    candle = _detect_candle_pattern(candles)

    if prev_cl <= orb_high and cl > orb_high:
        reasons = [f"ORB breakout — price {cl:.0f} above opening range high {orb_high:.0f}"]
        if vol > vol_avg * 1.2:
            reasons.append(f"Volume {vol / vol_avg:.1f}x avg confirms")
        if rsi_val > 50:
            reasons.append(f"RSI {rsi_val:.0f} bullish")
        if candle.get("type") == "bullish":
            reasons.append(f"Bullish {candle.get('pattern', 'candle')} on breakout")
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "orb_breakout",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }

    if prev_cl >= orb_low and cl < orb_low:
        reasons = [f"ORB breakdown — price {cl:.0f} below opening range low {orb_low:.0f}"]
        if vol > vol_avg * 1.2:
            reasons.append(f"Volume {vol / vol_avg:.1f}x avg confirms")
        if rsi_val < 50:
            reasons.append(f"RSI {rsi_val:.0f} bearish")
        if candle.get("type") == "bearish":
            reasons.append(f"Bearish {candle.get('pattern', 'candle')} on breakdown")
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "orb_breakout",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }
    return None


def _check_psych_level(snap: Dict, candles: List[Dict], psych: Dict) -> Optional[Dict]:
    """
    Psychological level breakout/breakdown/bounce.
    Triggers when price crosses a round-number level (e.g. 24000, 24100 for Nifty).
    """
    if len(candles) < 3 or not psych:
        return None

    cl = float(candles[-1]["close"])
    prev_cl = float(candles[-2]["close"]) if len(candles) >= 2 else cl
    rsi_val = snap.get("rsi") or 50
    vol = snap.get("last_volume") or 0
    vol_avg = snap.get("volume_avg") or 1
    candle = _detect_candle_pattern(candles)

    minor_above = psych.get("minor_above", 0)
    minor_below = psych.get("minor_below", 0)
    major_above = psych.get("major_above", 0)
    major_below = psych.get("major_below", 0)

    # --- Breakout above minor level ---
    if minor_above > 0 and prev_cl <= minor_above and cl > minor_above:
        reasons = [f"Broke above psychological level {int(minor_above)}"]
        if vol > vol_avg:
            reasons.append("Volume supports breakout")
        if rsi_val > 50:
            reasons.append(f"RSI {rsi_val:.0f} bullish")
        strength_bonus = 5 if major_above > 0 and abs(minor_above - major_above) < 10 else 0
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "psych_level",
            "reason": " | ".join(reasons),
            "candle_info": candle,
            "_psych_bonus": strength_bonus,
        }

    # --- Breakdown below minor level ---
    if minor_below > 0 and prev_cl >= minor_below and cl < minor_below:
        reasons = [f"Broke below psychological level {int(minor_below)}"]
        if vol > vol_avg:
            reasons.append("Volume supports breakdown")
        if rsi_val < 50:
            reasons.append(f"RSI {rsi_val:.0f} bearish")
        strength_bonus = 5 if major_below > 0 and abs(minor_below - major_below) < 10 else 0
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "psych_level",
            "reason": " | ".join(reasons),
            "candle_info": candle,
            "_psych_bonus": strength_bonus,
        }

    # --- Rejection at minor_above (bearish) ---
    if minor_above > 0:
        dist_pct = abs(cl - minor_above) / minor_above * 100
        if dist_pct < 0.12 and rsi_val > 65 and candle.get("type") == "bearish":
            return {
                "direction": "PUT",
                "entry": cl,
                "strategy": "psych_level",
                "reason": (f"Rejection at psychological resistance {int(minor_above)} | "
                           f"RSI {rsi_val:.0f} overbought | Bearish {candle.get('pattern', 'candle')}"),
                "candle_info": candle,
            }

    # --- Support bounce at minor_below (bullish) ---
    if minor_below > 0:
        dist_pct = abs(cl - minor_below) / minor_below * 100
        if dist_pct < 0.12 and rsi_val < 35 and candle.get("type") == "bullish":
            return {
                "direction": "CALL",
                "entry": cl,
                "strategy": "psych_level",
                "reason": (f"Bounce at psychological support {int(minor_below)} | "
                           f"RSI {rsi_val:.0f} oversold | Bullish {candle.get('pattern', 'candle')}"),
                "candle_info": candle,
            }

    return None


def _check_prev_day_levels(snap: Dict, candles: List[Dict], daily_bias: Dict) -> Optional[Dict]:
    """
    Previous day high/low breakout in the adaptive engine.
    Uses daily_bias which already has pdh/pdl precomputed.
    """
    if len(candles) < 3:
        return None

    pdh = daily_bias.get("prev_day_high", 0)
    pdl = daily_bias.get("prev_day_low", 0)
    if pdh <= 0 and pdl <= 0:
        return None

    cl = float(candles[-1]["close"])
    prev_cl = float(candles[-2]["close"]) if len(candles) >= 2 else cl
    vol = snap.get("last_volume") or 0
    vol_avg = snap.get("volume_avg") or 1
    rsi_val = snap.get("rsi") or 50
    candle = _detect_candle_pattern(candles)

    if pdh > 0 and prev_cl <= pdh and cl > pdh:
        reasons = [f"Broke above Prev Day High {pdh:.0f} — strong bullish signal"]
        if vol > vol_avg * 1.1:
            reasons.append(f"Volume {vol / vol_avg:.1f}x avg confirms")
        if rsi_val > 50:
            reasons.append(f"RSI {rsi_val:.0f} bullish")
        return {
            "direction": "CALL",
            "entry": cl,
            "strategy": "prev_day_level",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }

    if pdl > 0 and prev_cl >= pdl and cl < pdl:
        reasons = [f"Broke below Prev Day Low {pdl:.0f} — strong bearish signal"]
        if vol > vol_avg * 1.1:
            reasons.append(f"Volume {vol / vol_avg:.1f}x avg confirms")
        if rsi_val < 50:
            reasons.append(f"RSI {rsi_val:.0f} bearish")
        return {
            "direction": "PUT",
            "entry": cl,
            "strategy": "prev_day_level",
            "reason": " | ".join(reasons),
            "candle_info": candle,
        }
    return None


_STRATEGY_CHECKS = {
    "breakout": _check_breakout,
    "vwap_trend": _check_vwap_trend,
    "momentum": _check_momentum,
    "reversal": _check_reversal,
    "bollinger_bounce": _check_bollinger_bounce,
    "sr_bounce": _check_reversal,
    "ema_trend": _check_ema_directional,
    "trend_shift": _check_trend_shift,
    "indicator_confirm": _check_indicator_confirm,
    "orb_breakout": _check_orb_breakout,
    "psych_level": _check_psych_level,
    "prev_day_level": _check_prev_day_levels,
    "avoid": lambda *a: None,
    "scalp_only": _check_momentum,
}


# ---------------------------------------------------------------------------
# Main Pipeline
# ---------------------------------------------------------------------------

ALL_STRATEGIES = [
    {"id": "breakout", "name": "Breakout"},
    {"id": "vwap_trend", "name": "VWAP Trend"},
    {"id": "momentum", "name": "Momentum Candle"},
    {"id": "reversal", "name": "Reversal"},
    {"id": "bollinger_bounce", "name": "Bollinger Bounce"},
    {"id": "ema_trend", "name": "EMA Directional"},
    {"id": "trend_shift", "name": "Trend Shift"},
    {"id": "indicator_confirm", "name": "Indicator Confirm"},
    {"id": "orb_breakout", "name": "ORB Breakout"},
    {"id": "psych_level", "name": "Psych Level"},
    {"id": "prev_day_level", "name": "Prev Day Level"},
]

# Minimum candles needed before we start scanning (need enough for EMA21)
_MIN_BARS_FOR_SCAN = 10

# After a signal fires, skip this many bars before same strategy+direction fires again
_COOLDOWN_BARS = 6


def _scan_at_bar(
    candles_up_to: List[Dict],
    daily_candles: List[Dict],
    market_state: Dict,
    recommended_ids: set,
    kill_active: bool,
    orb: Optional[Dict] = None,
    strike_interval: float = 50.0,
    daily_bias: Optional[Dict] = None,
) -> List[Dict]:
    """Run all strategy checks on candles up to a specific bar. Returns raw signals."""
    closes = [float(c["close"]) for c in candles_up_to]
    highs = [float(c["high"]) for c in candles_up_to]
    lows = [float(c["low"]) for c in candles_up_to]
    volumes = [float(c.get("volume", 0)) for c in candles_up_to]
    snap = compute_indicator_snapshot(closes, highs, lows, volumes)

    # Psychological levels for the current bar's price
    current_price = closes[-1] if closes else 0
    psych = _get_psych_levels(current_price, strike_interval) if current_price > 0 else {}

    # ATR for risk sizing
    atr_series = atr(highs, lows, closes, 14)
    current_atr = last_defined(atr_series) or 0

    results = []
    for strat in ALL_STRATEGIES:
        if kill_active:
            continue
        check_fn = _STRATEGY_CHECKS.get(strat["id"])
        if not check_fn:
            continue

        # Route arguments based on strategy type
        if strat["id"] == "breakout":
            result = check_fn(snap, candles_up_to, daily_candles)
        elif strat["id"] == "orb_breakout":
            result = check_fn(snap, candles_up_to, orb or {})
        elif strat["id"] == "psych_level":
            result = check_fn(snap, candles_up_to, psych)
        elif strat["id"] == "prev_day_level":
            result = check_fn(snap, candles_up_to, daily_bias or {})
        else:
            result = check_fn(snap, candles_up_to)

        if result is None:
            continue

        is_recommended = strat["id"] in recommended_ids
        strat_label = strat["name"]
        if not is_recommended:
            strat_label += " (off-state)"

        scoring = score_signal(
            result["direction"],
            result["entry"],
            market_state,
            result.get("candle_info", {}),
            snap,
            candles_up_to,
            daily_bias=daily_bias,
            psych=psych,
        )

        # Apply any psych bonus from the signal itself
        if result.get("_psych_bonus", 0):
            scoring["score"] = min(100, scoring["score"] + result["_psych_bonus"])

        risk = adapt_risk_advanced(
            market_state["state"],
            result["entry"],
            result["direction"],
            psych=psych,
            atr_val=current_atr,
            daily_bias=daily_bias,
        )
        time_str = str(candles_up_to[-1].get("date", ""))

        results.append({
            "type": result["direction"],
            "entry": result["entry"],
            "stop_loss": risk["stop_loss"],
            "target_1": risk["target_1"],
            "target_2": risk["target_2"],
            "target_rr": risk["target_rr"],
            "score": scoring["score"],
            "confidence": scoring["confidence"],
            "scoring_breakdown": scoring["breakdown"],
            "strategy_used": result["strategy"],
            "strategy_name": strat_label,
            "reason": result["reason"],
            "candle_pattern": result.get("candle_info", {}).get("pattern"),
            "position_advice": risk["position_advice"],
            "macro_aligned": risk.get("macro_aligned", False),
            "psych_levels": {
                "minor_above": psych.get("minor_above"),
                "minor_below": psych.get("minor_below"),
                "major_above": psych.get("major_above"),
                "major_below": psych.get("major_below"),
                "atm": psych.get("atm"),
            } if psych else None,
            "time": time_str,
            "is_recommended": is_recommended,
            "_bar_index": len(candles_up_to) - 1,
        })

    return results


def generate_adaptive_signals(
    candles: List[Dict[str, Any]],
    daily_candles: Optional[List[Dict[str, Any]]] = None,
    kill_switch_active: bool = False,
    consecutive_losses: int = 0,
    daily_pnl: float = 0,
    live_mode: bool = False,
    underlying: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Walk through every candle from 9:15 onward, running the adaptive
    pipeline at each bar to find signals at their actual time of occurrence.

    In live_mode=True, only checks the latest bar (for WebSocket efficiency).
    """
    if not candles or len(candles) < 5:
        return {
            "market_state": {"state": "SIDEWAYS", "direction": None, "confidence": 0, "reasons": ["No data"]},
            "selected_strategies": [],
            "signals": [],
            "kill_switch": {"active": False, "reason": None},
        }

    # Detect market state on full session for the overview banner
    market_state = detect_market_state(candles)

    kill_active = kill_switch_active
    kill_reason = None
    if consecutive_losses >= 3:
        kill_active = True
        kill_reason = f"{consecutive_losses} consecutive losses — auto-stopped"
    if market_state["state"] == "VOLATILE" and market_state["confidence"] > 70:
        kill_reason = kill_reason or "High volatility detected — reduced trading"

    recommended = select_strategies(market_state["state"])
    recommended_ids = {s["id"] for s in recommended}

    all_signals: List[Dict] = []

    if live_mode:
        # Live mode: only check the current (latest) bar window
        bar_signals = _scan_at_bar(
            candles,
            daily_candles or [],
            market_state,
            recommended_ids,
            kill_active,
        )
        for sig in bar_signals:
            sig.pop("_bar_index", None)
            all_signals.append(sig)
        all_signals.sort(key=lambda s: (not s.get("is_recommended", False), -s["score"]))
    else:
        # Historical / scan mode: walk through candles every 3rd bar for speed
        cooldown_map: Dict[str, int] = {}
        n = len(candles)
        step = 3  # check every 3rd bar (~15 min intervals for 5-min candles)

        for i in range(_MIN_BARS_FOR_SCAN, n, step):
            window = candles[: i + 1]

            # Re-detect market state only a few times during the session
            local_state = market_state
            if i == _MIN_BARS_FOR_SCAN or i == n - 1 or i % 18 == 0:
                local_state = detect_market_state(window)

            bar_signals = _scan_at_bar(
                window,
                daily_candles or [],
                local_state,
                recommended_ids,
                kill_active,
            )

            for sig in bar_signals:
                dedup_key = f"{sig['type']}_{sig['strategy_used']}"
                last_bar = cooldown_map.get(dedup_key, -999)
                if i - last_bar < _COOLDOWN_BARS:
                    continue
                cooldown_map[dedup_key] = i
                sig.pop("_bar_index", None)
                all_signals.append(sig)

        # Always check the very last bar too
        if n > _MIN_BARS_FOR_SCAN and (n - 1) % step != 0:
            last_signals = _scan_at_bar(
                candles, daily_candles or [], market_state, recommended_ids, kill_active,
            )
            for sig in last_signals:
                dedup_key = f"{sig['type']}_{sig['strategy_used']}"
                last_bar = cooldown_map.get(dedup_key, -999)
                if (n - 1) - last_bar < _COOLDOWN_BARS:
                    continue
                cooldown_map[dedup_key] = n - 1
                sig.pop("_bar_index", None)
                all_signals.append(sig)

        all_signals.sort(key=lambda s: (s.get("time", ""), -s["score"]))

    return {
        "market_state": market_state,
        "selected_strategies": recommended,
        "signals": all_signals,
        "kill_switch": {
            "active": kill_active,
            "reason": kill_reason,
            "consecutive_losses": consecutive_losses,
            "daily_pnl": daily_pnl,
        },
    }
