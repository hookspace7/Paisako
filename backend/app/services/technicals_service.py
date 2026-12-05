"""Technical snapshot service — computes sentiment, S/R levels, patterns, and indicator status.

Pure computation, no AI calls. Returns structured data for a Streak-like dashboard panel.
"""
from __future__ import annotations

import math
from typing import List, Optional, Sequence

from app.services.indicator_service import ema, sma, rsi, bollinger, vwap_from_bars, last_defined


def _f(v) -> float:
    try:
        f = float(v)
        return f if math.isfinite(f) else 0.0
    except (TypeError, ValueError):
        return 0.0


def pivot_levels(high: float, low: float, close: float) -> dict:
    """Classic floor pivot points: PP, S1-S3, R1-R3."""
    pp = (high + low + close) / 3
    return {
        "pp": round(pp, 2),
        "r1": round(2 * pp - low, 2),
        "r2": round(pp + (high - low), 2),
        "r3": round(high + 2 * (pp - low), 2),
        "s1": round(2 * pp - high, 2),
        "s2": round(pp - (high - low), 2),
        "s3": round(low - 2 * (high - pp), 2),
    }


def detect_patterns(candles: List[dict]) -> List[dict]:
    """Detect basic candlestick patterns from recent candles."""
    patterns: List[dict] = []
    if len(candles) < 3:
        return patterns

    for i in range(max(2, len(candles) - 20), len(candles)):
        c = candles[i]
        o, h, l, cl = _f(c.get("open")), _f(c.get("high")), _f(c.get("low")), _f(c.get("close"))
        ts = str(c.get("date", ""))
        body = abs(cl - o)
        full_range = h - l if h > l else 0.001

        prev = candles[i - 1]
        po, pcl = _f(prev.get("open")), _f(prev.get("close"))
        prev_body = abs(pcl - po)

        # Doji
        if body / full_range < 0.1 and full_range > 0:
            patterns.append({"name": "Doji", "time": ts, "type": "neutral"})

        # Hammer (bullish)
        lower_shadow = min(o, cl) - l
        upper_shadow = h - max(o, cl)
        if lower_shadow > 2 * body and upper_shadow < body * 0.5 and cl > o:
            patterns.append({"name": "Hammer", "time": ts, "type": "bullish"})

        # Shooting Star (bearish)
        if upper_shadow > 2 * body and lower_shadow < body * 0.5 and cl < o:
            patterns.append({"name": "Shooting Star", "time": ts, "type": "bearish"})

        # Bullish Engulfing
        if i >= 1 and po > pcl and cl > o and cl > po and o < pcl and body > prev_body:
            patterns.append({"name": "Bullish Engulfing", "time": ts, "type": "bullish"})

        # Bearish Engulfing
        if i >= 1 and pcl > po and o > cl and o > pcl and cl < po and body > prev_body:
            patterns.append({"name": "Bearish Engulfing", "time": ts, "type": "bearish"})

        # Three Black Crows
        if i >= 2:
            c1 = candles[i - 2]
            c2 = candles[i - 1]
            c3 = candles[i]
            if all(_f(x.get("close")) < _f(x.get("open")) for x in [c1, c2, c3]):
                if _f(c2.get("close")) < _f(c1.get("close")) and _f(c3.get("close")) < _f(c2.get("close")):
                    patterns.append({"name": "Three Black Crows", "time": ts, "type": "bearish"})

        # Three White Soldiers
        if i >= 2:
            c1 = candles[i - 2]
            c2 = candles[i - 1]
            c3 = candles[i]
            if all(_f(x.get("close")) > _f(x.get("open")) for x in [c1, c2, c3]):
                if _f(c2.get("close")) > _f(c1.get("close")) and _f(c3.get("close")) > _f(c2.get("close")):
                    patterns.append({"name": "Three White Soldiers", "time": ts, "type": "bullish"})

        # Inside bar
        if i >= 1:
            ph, pl = _f(prev.get("high")), _f(prev.get("low"))
            if h < ph and l > pl:
                patterns.append({"name": "Inside Bar", "time": ts, "type": "neutral"})

    return patterns[-10:]


def compute_sentiment(closes: Sequence[float], highs: Sequence[float], lows: Sequence[float], volumes: Sequence[float]) -> dict:
    """Count bullish/bearish/neutral indicators for the sentiment meter."""
    c = [float(x) for x in closes]
    if len(c) < 20:
        return {"bullish": 0, "bearish": 0, "neutral": 0, "indicators": []}

    indicators = []

    # EMA 9/21 crossover
    e9 = ema(c, 9)
    e21 = ema(c, 21)
    e9_last = last_defined(e9)
    e21_last = last_defined(e21)
    if e9_last and e21_last:
        if e9_last > e21_last:
            indicators.append({"name": "EMA 9/21", "signal": "bullish", "value": f"{e9_last:.2f} / {e21_last:.2f}"})
        elif e9_last < e21_last:
            indicators.append({"name": "EMA 9/21", "signal": "bearish", "value": f"{e9_last:.2f} / {e21_last:.2f}"})
        else:
            indicators.append({"name": "EMA 9/21", "signal": "neutral", "value": f"{e9_last:.2f}"})

    # SMA 5/20 crossover (Short Term)
    s5 = sma(c, 5)
    s20 = sma(c, 20)
    s5_last = last_defined(s5)
    s20_last = last_defined(s20)
    if s5_last and s20_last:
        if s5_last > s20_last:
            indicators.append({"name": "SMA 5/20 (Short)", "signal": "bullish", "value": f"{s5_last:.2f} / {s20_last:.2f}"})
        else:
            indicators.append({"name": "SMA 5/20 (Short)", "signal": "bearish", "value": f"{s5_last:.2f} / {s20_last:.2f}"})

    # SMA 20/50 crossover (Long Term)
    s50 = sma(c, 50)
    s50_last = last_defined(s50)
    if s20_last and s50_last:
        if s20_last > s50_last:
            indicators.append({"name": "SMA 20/50 (Long)", "signal": "bullish", "value": f"{s20_last:.2f} / {s50_last:.2f}"})
        else:
            indicators.append({"name": "SMA 20/50 (Long)", "signal": "bearish", "value": f"{s20_last:.2f} / {s50_last:.2f}"})

    # RSI
    rsi14 = last_defined(rsi(c, 14))
    if rsi14 is not None:
        if rsi14 > 60:
            indicators.append({"name": "RSI (14)", "signal": "bullish", "value": f"{rsi14:.1f}"})
        elif rsi14 < 40:
            indicators.append({"name": "RSI (14)", "signal": "bearish", "value": f"{rsi14:.1f}"})
        else:
            indicators.append({"name": "RSI (14)", "signal": "neutral", "value": f"{rsi14:.1f}"})

    # Bollinger Bands position
    bb_mid, bb_up, bb_low = bollinger(c, 20, 2.0)
    bb_u = last_defined(bb_up)
    bb_l = last_defined(bb_low)
    bb_m = last_defined(bb_mid)
    if bb_u and bb_l and bb_m:
        lc = c[-1]
        if lc > bb_u:
            indicators.append({"name": "Bollinger Bands", "signal": "bearish", "value": f"Above upper ({bb_u:.2f})"})
        elif lc < bb_l:
            indicators.append({"name": "Bollinger Bands", "signal": "bullish", "value": f"Below lower ({bb_l:.2f})"})
        elif lc > bb_m:
            indicators.append({"name": "Bollinger Bands", "signal": "bullish", "value": f"Above middle ({bb_m:.2f})"})
        else:
            indicators.append({"name": "Bollinger Bands", "signal": "bearish", "value": f"Below middle ({bb_m:.2f})"})

    # VWAP
    h_list = [float(x) for x in highs]
    l_list = [float(x) for x in lows]
    v_list = [float(x) if x else 0.0 for x in volumes]
    if len(h_list) == len(c) and len(l_list) == len(c) and len(v_list) == len(c):
        vw = vwap_from_bars(h_list, l_list, c, v_list)
        vwap_val = last_defined(vw)
        if vwap_val:
            if c[-1] > vwap_val:
                indicators.append({"name": "VWAP", "signal": "bullish", "value": f"{vwap_val:.2f}"})
            else:
                indicators.append({"name": "VWAP", "signal": "bearish", "value": f"{vwap_val:.2f}"})

    # Price vs SMA 20
    if s20_last:
        if c[-1] > s20_last:
            indicators.append({"name": "Price vs SMA 20", "signal": "bullish", "value": f"Price above ({s20_last:.2f})"})
        else:
            indicators.append({"name": "Price vs SMA 20", "signal": "bearish", "value": f"Price below ({s20_last:.2f})"})

    # MACD approximation (EMA 12 - EMA 26)
    e12 = last_defined(ema(c, 12))
    e26 = last_defined(ema(c, 26))
    if e12 and e26:
        macd_val = e12 - e26
        if macd_val > 0:
            indicators.append({"name": "MACD", "signal": "bullish", "value": f"{macd_val:.2f}"})
        else:
            indicators.append({"name": "MACD", "signal": "bearish", "value": f"{macd_val:.2f}"})

    # Momentum (close - close[10])
    if len(c) > 10:
        mom = c[-1] - c[-11]
        if mom > 0:
            indicators.append({"name": "Momentum (10)", "signal": "bullish", "value": f"{mom:.2f}"})
        else:
            indicators.append({"name": "Momentum (10)", "signal": "bearish", "value": f"{mom:.2f}"})

    bullish = sum(1 for i in indicators if i["signal"] == "bullish")
    bearish = sum(1 for i in indicators if i["signal"] == "bearish")
    neutral = sum(1 for i in indicators if i["signal"] == "neutral")

    return {"bullish": bullish, "bearish": bearish, "neutral": neutral, "indicators": indicators}


def compute_technicals_snapshot(candles: List[dict]) -> dict:
    """Full technical snapshot for dashboard display."""
    if not candles or len(candles) < 5:
        return {"error": "Insufficient data"}

    closes = [_f(c.get("close")) for c in candles]
    highs = [_f(c.get("high")) for c in candles]
    lows = [_f(c.get("low")) for c in candles]
    volumes = [_f(c.get("volume")) for c in candles]

    last = candles[-1]
    prev = candles[-2] if len(candles) >= 2 else last

    # Pivot from previous day
    pivots = pivot_levels(_f(prev.get("high")), _f(prev.get("low")), _f(prev.get("close")))

    # Sentiment
    sentiment = compute_sentiment(closes, highs, lows, volumes)

    # Pattern detection
    patterns = detect_patterns(candles[-30:])

    # SMA crossover status
    s5 = last_defined(sma(closes, 5))
    s20 = last_defined(sma(closes, 20))
    s50 = last_defined(sma(closes, 50))
    short_term = "bullish" if s5 and s20 and s5 > s20 else "bearish" if s5 and s20 else "neutral"
    long_term = "bullish" if s20 and s50 and s20 > s50 else "bearish" if s20 and s50 else "neutral"

    # RSI
    rsi_val = last_defined(rsi(closes, 14))
    rsi_signal = "neutral"
    if rsi_val:
        rsi_signal = "bullish" if rsi_val > 60 else "bearish" if rsi_val < 40 else "neutral"

    return {
        "ltp": closes[-1] if closes else 0,
        "change": round(closes[-1] - _f(prev.get("close")), 2) if len(closes) >= 2 else 0,
        "change_pct": round(((closes[-1] - _f(prev.get("close"))) / _f(prev.get("close"))) * 100, 2) if _f(prev.get("close")) else 0,
        "pivots": pivots,
        "sentiment": sentiment,
        "patterns": patterns,
        "sma_crossover": {
            "short_term": {"status": short_term, "sma5": round(s5, 2) if s5 else None, "sma20": round(s20, 2) if s20 else None},
            "long_term": {"status": long_term, "sma20": round(s20, 2) if s20 else None, "sma50": round(s50, 2) if s50 else None},
        },
        "rsi": {"value": round(rsi_val, 1) if rsi_val else None, "signal": rsi_signal},
    }
