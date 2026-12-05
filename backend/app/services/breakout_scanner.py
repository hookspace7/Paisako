"""Fast breakout/breakdown scanner using pure technical analysis.

Scans 5-min candles against key levels (prev day H/L, day open, VWAP, EMAs)
and returns structured signals — no AI call, so it's fast enough for polling.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, asdict
from typing import List, Optional, Sequence

from app.services.indicator_service import (
    ema,
    rsi,
    vwap_from_bars,
    volume_sma,
)


@dataclass
class BreakoutSignal:
    time: str
    candle_index: int
    level: float
    level_name: str
    signal_type: str  # "breakout" | "breakdown" | "crossover" | "vwap_reclaim" | "volume_spike"
    direction: str    # "bullish" | "bearish"
    strength: str     # "strong" | "moderate" | "weak"
    close: float
    description: str
    indicators: dict


def _safe_float(v) -> float:
    try:
        f = float(v)
        return f if math.isfinite(f) else 0.0
    except (TypeError, ValueError):
        return 0.0


def scan_breakouts(
    intraday_candles: List[dict],
    daily_candles: Optional[List[dict]] = None,
) -> List[dict]:
    """Scan 5-min candles for breakout/breakdown signals.

    Returns a list of signal dicts sorted by time (oldest first).
    """
    if not intraday_candles or len(intraday_candles) < 3:
        return []

    closes = [_safe_float(c.get("close")) for c in intraday_candles]
    highs = [_safe_float(c.get("high")) for c in intraday_candles]
    lows = [_safe_float(c.get("low")) for c in intraday_candles]
    volumes = [_safe_float(c.get("volume")) for c in intraday_candles]

    ema9 = ema(closes, 9)
    ema21 = ema(closes, 21)
    rsi14 = rsi(closes, 14)
    vwap_vals = vwap_from_bars(highs, lows, closes, volumes)
    vol_avg = volume_sma(volumes, 20)

    day_open = closes[0] if closes else 0.0
    day_high = max(highs) if highs else 0.0
    day_low = min(l for l in lows if l > 0) if any(l > 0 for l in lows) else 0.0

    prev_day_high = 0.0
    prev_day_low = 0.0
    prev_day_close = 0.0
    if daily_candles and len(daily_candles) >= 2:
        prev = daily_candles[-2]
        prev_day_high = _safe_float(prev.get("high"))
        prev_day_low = _safe_float(prev.get("low"))
        prev_day_close = _safe_float(prev.get("close"))

    signals: List[BreakoutSignal] = []

    for i in range(1, len(intraday_candles)):
        c = intraday_candles[i]
        ts = str(c.get("date", ""))
        close_now = closes[i]
        close_prev = closes[i - 1]
        high_now = highs[i]
        low_now = lows[i]
        vol_now = volumes[i]

        e9 = ema9[i] if i < len(ema9) else None
        e21 = ema21[i] if i < len(ema21) else None
        e9_prev = ema9[i - 1] if i - 1 < len(ema9) else None
        e21_prev = ema21[i - 1] if i - 1 < len(ema21) else None
        rsi_now = rsi14[i] if i < len(rsi14) else None
        vwap_now = vwap_vals[i] if i < len(vwap_vals) else None
        vwap_prev = vwap_vals[i - 1] if i - 1 < len(vwap_vals) else None
        vol_ma = vol_avg[i] if i < len(vol_avg) else None

        ind_snapshot = {
            "ema9": round(e9, 2) if e9 else None,
            "ema21": round(e21, 2) if e21 else None,
            "rsi": round(rsi_now, 2) if rsi_now else None,
            "vwap": round(vwap_now, 2) if vwap_now else None,
            "volume": int(vol_now),
            "volume_avg": int(vol_ma) if vol_ma else None,
        }

        vol_spike = vol_ma and vol_ma > 0 and vol_now > vol_ma * 1.5
        strength_from_vol = "strong" if vol_spike else "moderate"

        if prev_day_high > 0 and close_prev < prev_day_high and close_now > prev_day_high:
            signals.append(BreakoutSignal(
                time=ts, candle_index=i, level=prev_day_high,
                level_name="Previous Day High",
                signal_type="breakout", direction="bullish",
                strength=strength_from_vol, close=close_now,
                description=f"Close above Prev Day High ({prev_day_high:.2f})",
                indicators=ind_snapshot,
            ))

        if prev_day_low > 0 and close_prev > prev_day_low and close_now < prev_day_low:
            signals.append(BreakoutSignal(
                time=ts, candle_index=i, level=prev_day_low,
                level_name="Previous Day Low",
                signal_type="breakdown", direction="bearish",
                strength=strength_from_vol, close=close_now,
                description=f"Close below Prev Day Low ({prev_day_low:.2f})",
                indicators=ind_snapshot,
            ))

        if day_open > 0 and i >= 2:
            if close_prev < day_open and close_now > day_open:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=day_open,
                    level_name="Day Open",
                    signal_type="breakout", direction="bullish",
                    strength="moderate", close=close_now,
                    description=f"Reclaimed Day Open ({day_open:.2f})",
                    indicators=ind_snapshot,
                ))
            elif close_prev > day_open and close_now < day_open:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=day_open,
                    level_name="Day Open",
                    signal_type="breakdown", direction="bearish",
                    strength="moderate", close=close_now,
                    description=f"Lost Day Open ({day_open:.2f})",
                    indicators=ind_snapshot,
                ))

        if e9 and e21 and e9_prev and e21_prev:
            if e9_prev <= e21_prev and e9 > e21:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=close_now,
                    level_name="EMA 9/21",
                    signal_type="crossover", direction="bullish",
                    strength=strength_from_vol, close=close_now,
                    description=f"EMA 9 ({e9:.2f}) crossed above EMA 21 ({e21:.2f})",
                    indicators=ind_snapshot,
                ))
            elif e9_prev >= e21_prev and e9 < e21:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=close_now,
                    level_name="EMA 9/21",
                    signal_type="crossover", direction="bearish",
                    strength=strength_from_vol, close=close_now,
                    description=f"EMA 9 ({e9:.2f}) crossed below EMA 21 ({e21:.2f})",
                    indicators=ind_snapshot,
                ))

        if vwap_now and vwap_prev:
            if close_prev < vwap_prev and close_now > vwap_now:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=round(vwap_now, 2),
                    level_name="VWAP",
                    signal_type="vwap_reclaim", direction="bullish",
                    strength=strength_from_vol, close=close_now,
                    description=f"Reclaimed VWAP ({vwap_now:.2f}) with close at {close_now:.2f}",
                    indicators=ind_snapshot,
                ))
            elif close_prev > vwap_prev and close_now < vwap_now:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=round(vwap_now, 2),
                    level_name="VWAP",
                    signal_type="vwap_reclaim", direction="bearish",
                    strength=strength_from_vol, close=close_now,
                    description=f"Lost VWAP ({vwap_now:.2f}) with close at {close_now:.2f}",
                    indicators=ind_snapshot,
                ))

        if vol_spike and rsi_now:
            if rsi_now > 60 and close_now > close_prev:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=close_now,
                    level_name="Volume Spike",
                    signal_type="volume_spike", direction="bullish",
                    strength="strong", close=close_now,
                    description=f"Volume spike ({int(vol_now):,} vs avg {int(vol_ma):,}) with bullish RSI ({rsi_now:.1f})",
                    indicators=ind_snapshot,
                ))
            elif rsi_now < 40 and close_now < close_prev:
                signals.append(BreakoutSignal(
                    time=ts, candle_index=i, level=close_now,
                    level_name="Volume Spike",
                    signal_type="volume_spike", direction="bearish",
                    strength="strong", close=close_now,
                    description=f"Volume spike ({int(vol_now):,} vs avg {int(vol_ma):,}) with bearish RSI ({rsi_now:.1f})",
                    indicators=ind_snapshot,
                ))

    return [asdict(s) for s in signals]


def compute_key_levels(
    intraday_candles: List[dict],
    daily_candles: Optional[List[dict]] = None,
) -> List[dict]:
    """Return key S/R levels for chart overlay."""
    levels = []
    if not intraday_candles:
        return levels

    closes = [_safe_float(c.get("close")) for c in intraday_candles]
    highs = [_safe_float(c.get("high")) for c in intraday_candles]
    lows = [_safe_float(c.get("low")) for c in intraday_candles]
    volumes = [_safe_float(c.get("volume")) for c in intraday_candles]

    day_open = closes[0] if closes else 0.0
    if day_open > 0:
        levels.append({"name": "Day Open", "price": round(day_open, 2), "type": "neutral"})

    vwap_vals = vwap_from_bars(highs, lows, closes, volumes)
    last_vwap = None
    for v in reversed(vwap_vals):
        if v is not None and math.isfinite(v):
            last_vwap = v
            break
    if last_vwap:
        levels.append({"name": "VWAP", "price": round(last_vwap, 2), "type": "neutral"})

    if daily_candles and len(daily_candles) >= 2:
        prev = daily_candles[-2]
        pdh = _safe_float(prev.get("high"))
        pdl = _safe_float(prev.get("low"))
        pdc = _safe_float(prev.get("close"))
        if pdh > 0:
            levels.append({"name": "Prev Day High", "price": round(pdh, 2), "type": "resistance"})
        if pdl > 0:
            levels.append({"name": "Prev Day Low", "price": round(pdl, 2), "type": "support"})
        if pdc > 0:
            levels.append({"name": "Prev Close", "price": round(pdc, 2), "type": "neutral"})

    if daily_candles and len(daily_candles) >= 3:
        two_back = daily_candles[-3]
        h2 = _safe_float(two_back.get("high"))
        l2 = _safe_float(two_back.get("low"))
        if h2 > 0:
            levels.append({"name": "2-Day High", "price": round(h2, 2), "type": "resistance"})
        if l2 > 0:
            levels.append({"name": "2-Day Low", "price": round(l2, 2), "type": "support"})

    return levels
