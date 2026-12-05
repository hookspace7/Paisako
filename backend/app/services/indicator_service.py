"""
Technical indicators — pure Python, no pandas required.
Designed for last-bar / streaming use: compute on closes (and OHLCV for VWAP) without lookahead when
callers pass series only up to the *closed* bar for backtests.
"""
from __future__ import annotations

import math
from typing import List, Optional, Sequence, Tuple


def ema(values: Sequence[float], period: int) -> List[Optional[float]]:
    """Exponential moving average. Returns list aligned with input (None until period satisfied)."""
    if period < 1 or not values:
        return [None] * len(values)
    k = 2.0 / (period + 1)
    out: List[Optional[float]] = []
    prev: Optional[float] = None
    for i, v in enumerate(values):
        if not math.isfinite(v):
            out.append(prev)
            continue
        if i < period - 1:
            out.append(None)
            continue
        if i == period - 1:
            s = sum(values[j] for j in range(period) if math.isfinite(values[j]))
            prev = s / period
            out.append(prev)
        else:
            prev = v * k + (prev or 0) * (1 - k)
            out.append(prev)
    return out


def sma(values: Sequence[float], period: int) -> List[Optional[float]]:
    if period < 1 or len(values) < period:
        return [None] * len(values)
    out: List[Optional[float]] = [None] * (period - 1)
    for i in range(period - 1, len(values)):
        window = values[i - period + 1 : i + 1]
        if all(math.isfinite(x) for x in window):
            out.append(sum(window) / period)
        else:
            out.append(None)
    return out


def rsi(values: Sequence[float], period: int = 14) -> List[Optional[float]]:
    """Wilder RSI (standard 14)."""
    if len(values) < period + 1:
        return [None] * len(values)
    out: List[Optional[float]] = [None] * len(values)
    gains: List[float] = []
    losses: List[float] = []
    for i in range(1, len(values)):
        d = values[i] - values[i - 1]
        gains.append(max(d, 0.0))
        losses.append(max(-d, 0.0))
    if len(gains) < period:
        return out
    avg_g = sum(gains[:period]) / period
    avg_l = sum(losses[:period]) / period
    out[period] = _rsi_from_avgs(avg_g, avg_l)
    for i in range(period, len(gains)):
        avg_g = (avg_g * (period - 1) + gains[i]) / period
        avg_l = (avg_l * (period - 1) + losses[i]) / period
        out[i + 1] = _rsi_from_avgs(avg_g, avg_l)
    return out


def _rsi_from_avgs(avg_g: float, avg_l: float) -> Optional[float]:
    if avg_l == 0 and avg_g == 0:
        return 50.0
    if avg_l == 0:
        return 100.0
    rs = avg_g / avg_l
    return 100.0 - (100.0 / (1.0 + rs))


def bollinger(
    values: Sequence[float], period: int = 20, num_std: float = 2.0
) -> Tuple[List[Optional[float]], List[Optional[float]], List[Optional[float]]]:
    """Returns (middle, upper, lower). Middle is SMA."""
    mid = sma(values, period)
    upper: List[Optional[float]] = [None] * len(values)
    lower: List[Optional[float]] = [None] * len(values)
    for i in range(period - 1, len(values)):
        m = mid[i]
        if m is None:
            continue
        window = [values[j] for j in range(i - period + 1, i + 1) if math.isfinite(values[j])]
        if len(window) < period:
            continue
        mean = sum(window) / period
        var = sum((x - mean) ** 2 for x in window) / period
        sd = math.sqrt(var)
        upper[i] = m + num_std * sd
        lower[i] = m - num_std * sd
    return mid, upper, lower


def volume_sma(volumes: Sequence[float], period: int = 20) -> List[Optional[float]]:
    return sma(list(volumes), period)


def atr(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    period: int = 14,
) -> List[Optional[float]]:
    """Average True Range — Wilder smoothing."""
    n = min(len(highs), len(lows), len(closes))
    if n < 2:
        return [None] * n
    tr_list: List[float] = [highs[0] - lows[0]]
    for i in range(1, n):
        tr = max(
            highs[i] - lows[i],
            abs(highs[i] - closes[i - 1]),
            abs(lows[i] - closes[i - 1]),
        )
        tr_list.append(tr)
    out: List[Optional[float]] = [None] * n
    if len(tr_list) < period:
        return out
    avg = sum(tr_list[:period]) / period
    out[period - 1] = avg
    for i in range(period, len(tr_list)):
        avg = (avg * (period - 1) + tr_list[i]) / period
        out[i] = avg
    return out


def candle_body_ratio(opens: Sequence[float], highs: Sequence[float],
                      lows: Sequence[float], closes: Sequence[float]) -> List[float]:
    """Body-to-range ratio per candle (0-1). High = strong directional candle (marubozu-like)."""
    n = min(len(opens), len(highs), len(lows), len(closes))
    out: List[float] = []
    for i in range(n):
        rng = highs[i] - lows[i]
        if rng <= 0:
            out.append(0.0)
        else:
            out.append(abs(closes[i] - opens[i]) / rng)
    return out


def vwap_from_bars(
    highs: Sequence[float],
    lows: Sequence[float],
    closes: Sequence[float],
    volumes: Sequence[float],
) -> List[Optional[float]]:
    """
    Session / series VWAP: cumulative (typical * vol) / cumulative vol.
    Use intraday bars for true session VWAP; for daily bars it's an approximation.
    """
    n = min(len(highs), len(lows), len(closes), len(volumes))
    out: List[Optional[float]] = []
    cum_tp_v = 0.0
    cum_v = 0.0
    for i in range(n):
        h, l, c, vol = highs[i], lows[i], closes[i], volumes[i]
        if not all(math.isfinite(x) for x in (h, l, c)) or vol is None or vol < 0:
            out.append(out[-1] if out else None)
            continue
        tp = (h + l + c) / 3.0
        cum_tp_v += tp * float(vol)
        cum_v += float(vol)
        if cum_v > 0:
            out.append(cum_tp_v / cum_v)
        else:
            out.append(None)
    return out


def last_defined(series: List[Optional[float]]) -> Optional[float]:
    for v in reversed(series):
        if v is not None and math.isfinite(v):
            return v
    return None


def compute_indicator_snapshot(
    closes: Sequence[float],
    highs: Optional[Sequence[float]] = None,
    lows: Optional[Sequence[float]] = None,
    volumes: Optional[Sequence[float]] = None,
) -> dict:
    """Latest indicator values from full series (last closed bar + series end)."""
    c = [float(x) for x in closes if math.isfinite(float(x))]
    if len(c) < 3:
        return {}
    ema9 = last_defined(ema(c, 9))
    ema21 = last_defined(ema(c, 21))
    rsi14 = last_defined(rsi(c, 14))
    bb_mid, bb_up, bb_low = bollinger(c, 20, 2.0)
    vwap_val = None
    if highs is not None and lows is not None and volumes is not None:
        hv = [float(x) for x in highs[: len(c)]]
        lv = [float(x) for x in lows[: len(c)]]
        vv = [float(x) if x is not None else 0.0 for x in volumes[: len(c)]]
        if len(hv) == len(c) and len(lv) == len(c) and len(vv) == len(c):
            vw = vwap_from_bars(hv, lv, c, vv)
            vwap_val = last_defined(vw)
    vol_avg = None
    if volumes is not None and len(volumes) >= 20:
        vs = [float(x) if x is not None else 0.0 for x in volumes[: len(c)]]
        if len(vs) == len(c):
            vol_avg = last_defined(volume_sma(vs, 20))

    prev_high = max(c[-20:]) if len(c) >= 2 else c[-1]
    prev_low = min(c[-20:]) if len(c) >= 2 else c[-1]

    bb_upper_v = last_defined(bb_up)
    bb_lower_v = last_defined(bb_low)
    bb_width_pct = None
    if bb_upper_v and bb_lower_v and c[-1] > 0:
        bb_width_pct = ((bb_upper_v - bb_lower_v) / c[-1]) * 100

    ema_gap_pct = None
    if ema9 is not None and ema21 is not None and c[-1] > 0:
        ema_gap_pct = ((ema9 - ema21) / c[-1]) * 100

    atr_val = None
    if highs is not None and lows is not None:
        hv = [float(x) for x in highs[: len(c)]]
        lv = [float(x) for x in lows[: len(c)]]
        if len(hv) == len(c) and len(lv) == len(c):
            atr_val = last_defined(atr(hv, lv, c, 14))

    last_volume = None
    if volumes is not None and len(volumes) > 0:
        last_volume = float(volumes[-1]) if volumes[-1] is not None else None

    return {
        "ema9": ema9,
        "ema21": ema21,
        "rsi": rsi14,
        "bb_middle": last_defined(bb_mid),
        "bb_upper": bb_upper_v,
        "bb_lower": bb_lower_v,
        "bb_width_pct": bb_width_pct,
        "ema_gap_pct": ema_gap_pct,
        "atr": atr_val,
        "vwap": vwap_val,
        "volume_avg": vol_avg,
        "last_volume": last_volume,
        "previous_high": prev_high,
        "previous_low": prev_low,
        "last_close": c[-1],
    }
