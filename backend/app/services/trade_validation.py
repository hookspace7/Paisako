"""Five independent checks on completed candles, not a forecast or win probability."""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from statistics import median
from zoneinfo import ZoneInfo

from app.services.indicator_service import atr, ema, rsi
from app.services.smc_service import analyze_smc

INTERVAL_SECONDS = {"minute": 60, "3minute": 180, "5minute": 300,
                    "10minute": 600, "15minute": 900, "30minute": 1800,
                    "60minute": 3600, "day": 86400}
MIN_BARS = 100


def prepare_candles(candles, interval, *, continuous=True, now=None):
    """Normalize rows together so invalid prices cannot shift OHLCV alignment."""
    seconds = INTERVAL_SECONDS[interval]
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    zone = timezone.utc if continuous else ZoneInfo("Asia/Kolkata")
    rows, invalid, duplicate = {}, 0, 0
    for row in candles:
        try:
            raw_time = row.get("date") or row.get("time")
            dt = datetime.fromtimestamp(raw_time, timezone.utc) if isinstance(raw_time, (int, float)) else datetime.fromisoformat(str(raw_time).replace("Z", "+00:00"))
            dt = dt.replace(tzinfo=zone) if dt.tzinfo is None else dt
            dt = dt.astimezone(timezone.utc)
            values = {key: float(row[key]) for key in ("open", "high", "low", "close")}
            values["volume"] = float(row.get("volume") or 0)
            if not all(math.isfinite(v) for v in values.values()):
                raise ValueError("Non-finite candle")
            if min(values[k] for k in ("open", "high", "low", "close")) <= 0 or values["volume"] < 0:
                raise ValueError("Invalid price or volume")
            if values["low"] > min(values["open"], values["close"]) or values["high"] < max(values["open"], values["close"]):
                raise ValueError("Invalid candle range")
            if dt > now:
                raise ValueError("Future candle")
            if dt in rows:
                duplicate += 1
            rows[dt] = {"date": dt.astimezone(zone).isoformat(), **values}
        except (ValueError, TypeError, KeyError, OverflowError):
            invalid += 1
    ordered = sorted(rows)
    closed_times = []
    for dt in ordered:
        end = dt + timedelta(seconds=seconds)
        if not continuous:
            local = dt.astimezone(zone)
            session_end = local.replace(hour=15, minute=30, second=0, microsecond=0)
            end = min(end, session_end.astimezone(timezone.utc))
        if end <= now:
            closed_times.append(dt)
    closed = [rows[t] for t in closed_times]
    recent_times = closed_times[-101:]
    gaps = sum((b - a).total_seconds() > seconds * 1.5 for a, b in zip(recent_times, recent_times[1:])) if continuous else 0
    last_end = closed_times[-1] + timedelta(seconds=seconds) if closed_times else None
    stale = last_end is None or (now - last_end).total_seconds() > seconds * 2
    return [rows[t] for t in ordered], closed, {
        "invalid_rows": invalid, "duplicates_removed": duplicate, "recent_gaps": gaps,
        "forming_candles": len(ordered) - len(closed), "stale": stale,
        "closed_bars": len(closed), "required_bars": MIN_BARS,
        "as_of": closed[-1]["date"] if closed else None,
    }


def validate_trade(candles, smc, quality):
    ids = [("trend", "EMA 21 / 50"), ("momentum", "RSI 14"),
           ("volatility", "ATR 14"), ("volume", "Relative volume"), ("structure", "SMC structure")]
    checks = [{"id": key, "name": name, "status": "unavailable", "value": None,
               "detail": f"Waiting for {MIN_BARS} completed candles"} for key, name in ids]
    result = {"signal": "WAIT", "trend": "neutral", "agreement": 0, "total_checks": 5,
              "checks": checks, "blockers": [], "levels": None,
              "summary": "Not enough completed candles to validate a setup.", "quality": quality}
    if len(candles) < MIN_BARS:
        result["blockers"] = [f"Only {len(candles)} of {MIN_BARS} required completed candles"]
        return result

    c = [b["close"] for b in candles]
    h = [b["high"] for b in candles]
    l = [b["low"] for b in candles]
    v = [b["volume"] for b in candles]
    fast, slow = ema(c, 21), ema(c, 50)
    momentum = rsi(c, 14)[-1]
    atrs = atr(h, l, c, 14)
    volatility = atrs[-1]
    price = c[-1]
    scale = max(volatility, price * 1e-8)
    gap = (fast[-1] - slow[-1]) / scale
    slope = (fast[-1] - fast[-4]) / scale
    trend = "bullish" if gap > 0.15 and slope > 0.05 and price > fast[-1] else "bearish" if gap < -0.15 and slope < -0.05 and price < fast[-1] else "neutral"
    direction = 1 if trend == "bullish" else -1 if trend == "bearish" else 0
    momentum_bias = "bullish" if 52 <= momentum <= 70 else "bearish" if 30 <= momentum <= 48 else "neutral"
    momentum_ok = direction != 0 and momentum_bias == trend
    baseline = median([x for x in atrs[-51:-1] if x is not None])
    atr_ratio = volatility / baseline if baseline > 0 else 0
    extension = abs(price - fast[-1]) / scale
    atr_ok = volatility > 0 and 0.5 <= atr_ratio <= 2 and extension <= 2
    avg_volume = sum(v[-21:-1]) / 20
    relative_volume = v[-1] / avg_volume if avg_volume > 0 else None
    volume_ok = relative_volume is not None and relative_volume >= 1.1 and direction * (price - candles[-1]["open"]) > 0
    events = smc.get("structure_events", [])
    last_event = events[-1] if events else None
    structure_bias = last_event["direction"] if last_event else "neutral"
    event_age = len(candles) - 1 - last_event["index"] if last_event else None
    structure_ok = bool(last_event and direction and structure_bias == trend and event_age <= 8
                        and direction * (price - last_event["level"]) > 0)
    blockers = []
    if quality["stale"]:
        blockers.append("Candle feed is stale; wait for fresh completed data")
    if quality["invalid_rows"] or quality["recent_gaps"]:
        blockers.append("Candle history has invalid rows or recent gaps")
    if not direction:
        blockers.append("Trend is mixed or range-bound")
    if not momentum_ok:
        blockers.append("Momentum is stretched" if momentum > 70 or momentum < 30 else "Momentum does not confirm the trend")
    if not atr_ok:
        blockers.append("Price is more than 2 ATR from EMA 21" if extension > 2 else "Volatility is outside its recent working range")
    if not volume_ok:
        blockers.append("Volume is unavailable" if relative_volume is None else "Need a directional close with at least 1.1x relative volume")
    if not structure_ok:
        blockers.append("Need a recent structure break that still holds in the trend direction")

    checks = [
        {"id": "trend", "name": "EMA 21 / 50", "status": trend, "value": round(fast[-1], 6),
         "detail": f"{trend.capitalize()} alignment; EMA 50 {slow[-1]:.6g}", "passed": bool(direction)},
        {"id": "momentum", "name": "RSI 14", "status": momentum_bias, "value": round(momentum, 1),
         "detail": "Stretched; wait for a reset" if momentum > 70 or momentum < 30 else f"{momentum_bias.capitalize()} momentum", "passed": momentum_ok},
        {"id": "volatility", "name": "ATR 14", "status": "confirmed" if atr_ok else "caution", "value": round(volatility, 6),
         "detail": f"{atr_ratio:.2f}x recent ATR; {extension:.2f} ATR from EMA 21", "passed": atr_ok},
        {"id": "volume", "name": "Relative volume", "status": "confirmed" if volume_ok else "caution", "value": round(relative_volume, 2) if relative_volume is not None else None,
         "detail": "Versus the previous 20 completed bars" if relative_volume is not None else "No usable volume reported", "passed": volume_ok},
        {"id": "structure", "name": "SMC structure", "status": structure_bias if structure_ok else "neutral", "value": last_event["type"] if last_event else None,
         "detail": f"{structure_bias.capitalize()} break {event_age} bars ago" if last_event else "No confirmed structure break", "passed": structure_ok},
    ]

    levels = None
    if direction:
        swing_kind = "low" if direction > 0 else "high"
        pivots = [s for s in smc.get("swing_points", []) if s["kind"] == swing_kind and direction * (price - s["price"]) > 0]
        if pivots:
            structure_stop = pivots[-1]["price"] - direction * 0.25 * scale
            stop = min(structure_stop, price - 1.5 * scale) if direction > 0 else max(structure_stop, price + 1.5 * scale)
            risk = abs(price - stop)
            if stop <= 0 or risk > 3 * scale:
                blockers.append("Structural invalidation is too far from the reference price")
            else:
                target = price + direction * 2 * risk
                obstacles = [s["price"] for s in smc.get("swing_points", []) if s["kind"] != swing_kind and direction * (s["price"] - price) > 0]
                for zone in smc.get("order_blocks", []) + smc.get("fair_value_gaps", []):
                    if zone["type"] != trend:
                        edge = zone["bottom"] if direction > 0 else zone["top"]
                        if direction * (edge - price) > 0:
                            obstacles.append(edge)
                obstacle = min(obstacles, key=lambda x: abs(x - price)) if obstacles else None
                if target <= 0:
                    blockers.append("No valid positive-price target")
                elif obstacle is not None and abs(obstacle - price) < 2 * risk:
                    blockers.append("Opposing structure leaves less than 2R of room")
                else:
                    levels = {"reference": price, "invalidation": stop, "target": target,
                              "risk_reward": 2, "risk_per_unit": risk, "next_obstacle": obstacle}
        else:
            blockers.append("No confirmed swing for structural invalidation")
    signal = ("BUY" if direction > 0 else "SELL") if not blockers else "WAIT"
    result.update(signal=signal, trend=trend, checks=checks, blockers=blockers,
                  agreement=sum(bool(x["passed"]) for x in checks), levels=levels,
                  summary=(f"{'Long' if direction > 0 else 'Short'} setup passes all five checks at the last close."
                           if signal != "WAIT" else blockers[0]))
    return result


def build_analysis_snapshot(candles, interval, *, continuous=True, now=None):
    chart, closed, quality = prepare_candles(candles, interval, continuous=continuous, now=now)
    analysis = analyze_smc(closed)
    validation = validate_trade(closed, analysis, quality)
    analysis.update(validation=validation, chart_candles=chart, data_quality=quality,
                    signal=validation["signal"], bias=validation["trend"],
                    confidence=validation["agreement"] * 20,
                    confidence_kind="rule_agreement_not_probability")
    return analysis
