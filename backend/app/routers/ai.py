"""AI analysis endpoints."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import Optional

from app.auth.dependencies import get_access_token, get_broker
from app.broker import BrokerClient
from app.services.ai_service import (
    analyze_combined,
    analyze_structured,
    generate_trade_ideas,
    get_insights_and_news,
    validate_trading_signal,
)
from app.services.chart_service import chart_to_base64
from app.services.instrument_service import get_instrument_token, _normalize_symbol
from app.services.option_chain_service import build_option_chain_summary
from app.services.trade_history import format_learning_context, save_session
from app.services.option_resolver import resolve_option_symbol, estimate_delta
from app.services.breakout_scanner import scan_breakouts, compute_key_levels
from app.services.adaptive_engine import generate_adaptive_signals, detect_market_state
from app.services.risk_engine import get_or_create_state, get_risk_snapshot
from app.services.fno_rules import atm_strike, get_lot_size, get_strike_interval
from datetime import datetime, timedelta
from typing import Dict, List

router = APIRouter()


class ValidateSignalRequest(BaseModel):
    signal: dict
    notes: str = ""


@router.post("/validate-signal")
async def validate_signal(
    body: ValidateSignalRequest,
    _session: str = Depends(get_access_token),
):
    """AI validation of a strategy-engine signal (confidence + reasoning)."""
    return validate_trading_signal(body.signal, notes=body.notes)


class AnalyzeRequest(BaseModel):
    symbol: str
    message: str = ""
    interval: str = "day"
    days: int = 90
    include_vision: bool = True


@router.post("/analyze")
async def analyze(
    body: AnalyzeRequest,
    broker: BrokerClient = Depends(get_broker),
):
    """
    Analyze symbol with AI: fetches historical data,
    computes indicators, runs structured analysis and optionally
    vision analysis on chart image.
    """
    token = get_instrument_token(broker, body.symbol)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")
    to_dt = datetime.now()
    from_dt = to_dt - timedelta(days=body.days)
    if body.interval == "day":
        from_dt = from_dt.replace(hour=0, minute=0, second=0, microsecond=0)
        to_dt = to_dt.replace(hour=23, minute=59, second=59, microsecond=999999)
    else:
        from_dt = from_dt.replace(hour=9, minute=15, second=0, microsecond=0)
        to_dt = to_dt.replace(hour=15, minute=30, second=0, microsecond=0)
    try:
        candles = broker.historical_data(token, from_dt, to_dt, body.interval)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not candles:
        raise HTTPException(status_code=404, detail="No historical data for this symbol")
    chart_b64 = None
    if body.include_vision:
        chart_b64 = chart_to_base64(candles, body.symbol)
    result = analyze_combined(body.symbol, candles, chart_b64, body.message)
    return result


@router.post("/analyze/structured")
async def analyze_structured_only(
    symbol: str,
    message: str = "",
    broker: BrokerClient = Depends(get_broker),
):
    """Analyze using only structured OHLC data (no vision)."""
    token = get_instrument_token(broker, symbol)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")
    to_dt = datetime.now()
    from_dt = to_dt - timedelta(days=90)
    from_dt = from_dt.replace(hour=0, minute=0, second=0, microsecond=0)
    to_dt = to_dt.replace(hour=23, minute=59, second=59, microsecond=999999)
    try:
        candles = broker.historical_data(token, from_dt, to_dt, "day")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not candles:
        raise HTTPException(status_code=404, detail="No historical data")
    analysis = analyze_structured(symbol, candles, message)
    return {"symbol": symbol, "analysis": analysis}


class TradeIdeasRequest(BaseModel):
    symbol: str
    underlying: Optional[str] = None
    date: Optional[str] = None  # ISO date e.g. "2026-03-20"; None = today


UNDERLYING_MAP = {
    "NIFTY": "NSE:NIFTY 50",
    "NIFTY50": "NSE:NIFTY 50",
    "NSE:NIFTY": "NSE:NIFTY 50",
    "NSE:NIFTY 50": "NSE:NIFTY 50",
    "BANKNIFTY": "NSE:NIFTY BANK",
    "NSE:NIFTYBANK": "NSE:NIFTY BANK",
    "NSE:NIFTY BANK": "NSE:NIFTY BANK",
    "SENSEX": "BSE:SENSEX",
    "BSE:SENSEX": "BSE:SENSEX",
    "FINNIFTY": "NSE:NIFTY FIN SERVICE",
    "NSE:NIFTY FIN SERVICE": "NSE:NIFTY FIN SERVICE",
    "MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
    "NSE:MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
}

UNDERLYING_OC_NAME = {
    "NSE:NIFTY 50": "NIFTY",
    "NSE:NIFTY BANK": "BANKNIFTY",
    "BSE:SENSEX": "SENSEX",
    "NSE:NIFTY FIN SERVICE": "FINNIFTY",
    "NSE:NIFTY MIDCAP SELECT": "MIDCPNIFTY",
}


def _backtest_idea(idea: dict, candles_after_entry: list[dict]) -> dict:
    """Backtest a trade idea with partial-booking logic (T1 + T2)."""
    entry_mid = (
        (idea.get("entry_price_range", {}).get("min", 0) +
         idea.get("entry_price_range", {}).get("max", 0)) / 2
    )
    sl = idea.get("stop_loss_index_level", 0)
    t1 = idea.get("target_1_level") or 0
    t2 = idea.get("target_index_level", 0)
    direction = (idea.get("direction") or "").upper()
    is_bullish = "CE" in direction or "CALL" in direction

    result = {
        "entry_level": round(entry_mid, 2),
        "sl_level": sl,
        "t1_level": t1,
        "target_level": t2,
        "outcome": "open",
        "t1_hit": False,
        "t1_hit_time": None,
        "exit_level": None,
        "exit_time": None,
        "points_gained": None,
        "partial_points": None,
    }

    t1_booked = False
    trailing_sl = sl

    for c in candles_after_entry:
        high = float(c.get("high", 0))
        low = float(c.get("low", 0))

        if is_bullish:
            # Check T1 first (partial book)
            if t1 and not t1_booked and high >= t1:
                t1_booked = True
                result["t1_hit"] = True
                result["t1_hit_time"] = str(c.get("date", ""))
                result["partial_points"] = round(t1 - entry_mid, 2)
                trailing_sl = t1  # move SL to T1 for remaining qty

            active_sl = trailing_sl if t1_booked else sl

            # Check SL
            if active_sl and low <= active_sl:
                result["outcome"] = "t1_partial_sl" if t1_booked else "sl_hit"
                result["exit_level"] = active_sl
                result["exit_time"] = str(c.get("date", ""))
                if t1_booked:
                    half_t1 = (t1 - entry_mid) * 0.5
                    half_trail = (active_sl - entry_mid) * 0.5
                    result["points_gained"] = round(half_t1 + half_trail, 2)
                else:
                    result["points_gained"] = round(active_sl - entry_mid, 2)
                break

            # Check T2 (full target)
            if t2 and high >= t2:
                result["outcome"] = "target_hit"
                result["exit_level"] = t2
                result["exit_time"] = str(c.get("date", ""))
                if t1_booked:
                    half_t1 = (t1 - entry_mid) * 0.5
                    half_t2 = (t2 - entry_mid) * 0.5
                    result["points_gained"] = round(half_t1 + half_t2, 2)
                else:
                    result["points_gained"] = round(t2 - entry_mid, 2)
                break
        else:
            # Bearish (PE) — mirrored logic
            if t1 and not t1_booked and low <= t1:
                t1_booked = True
                result["t1_hit"] = True
                result["t1_hit_time"] = str(c.get("date", ""))
                result["partial_points"] = round(entry_mid - t1, 2)
                trailing_sl = t1

            active_sl = trailing_sl if t1_booked else sl

            if active_sl and high >= active_sl:
                result["outcome"] = "t1_partial_sl" if t1_booked else "sl_hit"
                result["exit_level"] = active_sl
                result["exit_time"] = str(c.get("date", ""))
                if t1_booked:
                    half_t1 = (entry_mid - t1) * 0.5
                    half_trail = (entry_mid - active_sl) * 0.5
                    result["points_gained"] = round(half_t1 + half_trail, 2)
                else:
                    result["points_gained"] = round(entry_mid - active_sl, 2)
                break

            if t2 and low <= t2:
                result["outcome"] = "target_hit"
                result["exit_level"] = t2
                result["exit_time"] = str(c.get("date", ""))
                if t1_booked:
                    half_t1 = (entry_mid - t1) * 0.5
                    half_t2 = (entry_mid - t2) * 0.5
                    result["points_gained"] = round(half_t1 + half_t2, 2)
                else:
                    result["points_gained"] = round(entry_mid - t2, 2)
                break

    # Day-end close if nothing hit
    if result["outcome"] == "open" and candles_after_entry:
        last = candles_after_entry[-1]
        last_close = float(last.get("close", entry_mid))
        result["exit_level"] = round(last_close, 2)
        result["exit_time"] = str(last.get("date", ""))
        if t1_booked:
            half_t1 = ((t1 - entry_mid) if is_bullish else (entry_mid - t1)) * 0.5
            half_day = ((last_close - entry_mid) if is_bullish else (entry_mid - last_close)) * 0.5
            result["points_gained"] = round(half_t1 + half_day, 2)
        else:
            if is_bullish:
                result["points_gained"] = round(last_close - entry_mid, 2)
            else:
                result["points_gained"] = round(entry_mid - last_close, 2)

    return result


@router.post("/trade-ideas")
async def get_trade_ideas(
    body: TradeIdeasRequest,
    broker: BrokerClient = Depends(get_broker),
):
    """AI-powered option trade ideas for an index.

    Fetches intraday candles (9:15 → 15:30), recent daily candles,
    a live quote, and the option chain, then asks GPT-4o for structured
    trade suggestions with indicator reasoning.

    Pass ``date`` (ISO format e.g. "2026-03-20") to analyse a historical
    session.  Backtest results are included for past dates.
    """
    raw_sym = body.symbol.strip().upper()
    normalized = UNDERLYING_MAP.get(raw_sym) or _normalize_symbol(raw_sym)

    token = get_instrument_token(broker, normalized)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")

    now = datetime.now()

    if body.date:
        try:
            target_date = datetime.strptime(body.date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format — use YYYY-MM-DD")
        is_historical = target_date.date() < now.date()
    else:
        target_date = now
        is_historical = False

    intraday_from = target_date.replace(hour=9, minute=15, second=0, microsecond=0)
    intraday_to = target_date.replace(hour=15, minute=30, second=0, microsecond=0) if is_historical else now
    intra_candles = []
    try:
        intra_candles = broker.historical_data(token, intraday_from, intraday_to, "5minute")
    except Exception:
        pass

    daily_from = target_date - timedelta(days=60)
    daily_from = daily_from.replace(hour=0, minute=0, second=0, microsecond=0)
    daily_to = target_date.replace(hour=23, minute=59, second=59, microsecond=999999)
    daily_candles = []
    try:
        daily_candles = broker.historical_data(token, daily_from, daily_to, "day")
    except Exception:
        pass

    quote_data: dict = {}
    try:
        q = broker.quote(normalized)
        if normalized in q:
            quote_data = dict(q[normalized])
    except Exception:
        pass

    oc_name = body.underlying or UNDERLYING_OC_NAME.get(normalized)
    option_chain = None
    if oc_name:
        try:
            option_chain = build_option_chain_summary(broker, oc_name, max_strikes=12)
        except Exception:
            pass

    if not intra_candles and not daily_candles:
        raise HTTPException(status_code=400, detail="No market data available — market may be closed or no data for this date")

    sym_label = normalized.split(":")[-1] if ":" in normalized else normalized

    learning = format_learning_context(sym_label, limit=5)
    result = generate_trade_ideas(
        sym_label, intra_candles, daily_candles, quote_data, option_chain,
        learning_context=learning,
    )

    serialisable_candles = []
    for c in intra_candles:
        serialisable_candles.append({
            "date": str(c.get("date", "")),
            "open": float(c.get("open", 0)),
            "high": float(c.get("high", 0)),
            "low": float(c.get("low", 0)),
            "close": float(c.get("close", 0)),
            "volume": int(c.get("volume", 0)),
        })
    result["candles"] = serialisable_candles
    result["date"] = body.date or now.strftime("%Y-%m-%d")
    result["is_historical"] = is_historical

    if is_historical and result.get("ideas"):
        for idea in result["ideas"]:
            entry_max = idea.get("entry_price_range", {}).get("max", 0)
            after = [
                c for c in intra_candles
                if float(c.get("high", 0)) >= 0 and (
                    float(c.get("close", 0)) > 0
                )
            ]
            entry_idx = 0
            for idx, c in enumerate(after):
                low = float(c.get("low", 0))
                high = float(c.get("high", 0))
                if low <= entry_max <= high or (idx > 0 and float(after[idx - 1].get("close", 0)) <= entry_max <= high):
                    entry_idx = idx + 1
                    break

            idea["backtest"] = _backtest_idea(idea, after[entry_idx:])

        try:
            save_session(
                sym_label,
                body.date or now.strftime("%Y-%m-%d"),
                result["ideas"],
                summary=result.get("summary", ""),
            )
        except Exception:
            pass

    result["has_learning_data"] = learning is not None
    return result


class BreakoutScanRequest(BaseModel):
    symbol: str
    underlying: Optional[str] = None
    date: Optional[str] = None  # ISO date e.g. "2026-03-20"; None = today


@router.post("/breakout-scan")
async def breakout_scan(
    body: BreakoutScanRequest,
    broker: BrokerClient = Depends(get_broker),
):
    """Fast technical breakout scan — no AI call, pure indicator math.

    Returns signals found in the session, plus key S/R levels.
    Pass ``date`` (ISO format) to scan a historical session for backtesting.
    """
    raw_sym = body.symbol.strip().upper()
    normalized = UNDERLYING_MAP.get(raw_sym) or _normalize_symbol(raw_sym)

    token = get_instrument_token(broker, normalized)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")

    now = datetime.now()

    if body.date:
        try:
            target_date = datetime.strptime(body.date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format — use YYYY-MM-DD")
        is_historical = target_date.date() < now.date()
    else:
        target_date = now
        is_historical = False

    intraday_from = target_date.replace(hour=9, minute=15, second=0, microsecond=0)
    intraday_to = target_date.replace(hour=15, minute=30, second=0, microsecond=0) if is_historical else now

    intra_candles = []
    try:
        intra_candles = broker.historical_data(token, intraday_from, intraday_to, "5minute")
    except Exception:
        pass

    daily_from = target_date - timedelta(days=10)
    daily_from = daily_from.replace(hour=0, minute=0, second=0, microsecond=0)
    daily_to = target_date.replace(hour=23, minute=59, second=59, microsecond=999999)
    daily_candles = []
    try:
        daily_candles = broker.historical_data(token, daily_from, daily_to, "day")
    except Exception:
        pass

    if not intra_candles:
        raise HTTPException(status_code=400, detail="No intraday data — market may be closed or no data for this date")

    signals = scan_breakouts(intra_candles, daily_candles)
    levels = compute_key_levels(intra_candles, daily_candles)

    quote_data: dict = {}
    if not is_historical:
        try:
            q = broker.quote(normalized)
            if normalized in q:
                quote_data = dict(q[normalized])
        except Exception:
            pass

    ltp = quote_data.get("last_price") or 0

    serialisable_candles = []
    for c in intra_candles:
        serialisable_candles.append({
            "date": str(c.get("date", "")),
            "open": float(c.get("open", 0)),
            "high": float(c.get("high", 0)),
            "low": float(c.get("low", 0)),
            "close": float(c.get("close", 0)),
            "volume": int(c.get("volume", 0)),
        })

    return {
        "symbol": normalized,
        "ltp": ltp,
        "scan_time": now.isoformat(),
        "date": body.date or now.strftime("%Y-%m-%d"),
        "is_historical": is_historical,
        "signals": signals,
        "levels": levels,
        "candles": serialisable_candles,
        "candle_count": len(intra_candles),
    }


class SimulateTradeRequest(BaseModel):
    symbol: str          # e.g. "NSE:NIFTY"
    underlying: str      # e.g. "NIFTY"
    date: str            # ISO date for backtest
    direction: str       # "BUY CE" or "BUY PE"
    moneyness: str = "ATM"  # "ATM" or "ITM"
    entry_time: str      # "09:25" — breakout time
    exit_time: str       # "11:00" — user's chosen exit deadline
    profit_target: float  # points on index level
    stop_loss: float     # index SL level (absolute)
    entry_level: float   # index level at entry


@router.post("/simulate-trade")
async def simulate_trade(
    body: SimulateTradeRequest,
    broker: BrokerClient = Depends(get_broker),
):
    """Simulate a single trade on a historical date.

    Walks 5-min candles from entry_time to exit_time, checking whether
    the profit target or stop-loss is hit first.  Also resolves the
    actual option tradingsymbol and estimates premium P&L via delta.
    """
    raw_sym = body.symbol.strip().upper()
    normalized = UNDERLYING_MAP.get(raw_sym) or _normalize_symbol(raw_sym)

    token = get_instrument_token(broker, normalized)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")

    try:
        target_date = datetime.strptime(body.date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format — use YYYY-MM-DD")

    intraday_from = target_date.replace(hour=9, minute=15, second=0, microsecond=0)
    intraday_to = target_date.replace(hour=15, minute=30, second=0, microsecond=0)
    try:
        all_candles = broker.historical_data(token, intraday_from, intraday_to, "5minute")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to fetch candles: {e}")

    if not all_candles:
        raise HTTPException(status_code=400, detail="No intraday data for this date")

    # Parse entry/exit times
    try:
        entry_h, entry_m = map(int, body.entry_time.split(":"))
        exit_h, exit_m = map(int, body.exit_time.split(":"))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Invalid time format — use HH:MM")

    entry_dt = target_date.replace(hour=entry_h, minute=entry_m, second=0, microsecond=0)
    exit_dt = target_date.replace(hour=exit_h, minute=exit_m, second=0, microsecond=0)

    # Filter candles in the simulation window
    window_candles = []
    for c in all_candles:
        cdt_str = str(c.get("date", ""))
        try:
            cdt = datetime.fromisoformat(cdt_str.replace("+05:30", "").replace("Z", ""))
        except Exception:
            continue
        if entry_dt <= cdt <= exit_dt:
            window_candles.append(c)

    if not window_candles:
        raise HTTPException(status_code=400, detail="No candles in the selected time window")

    # Determine direction
    direction_upper = body.direction.upper()
    is_bullish = "CE" in direction_upper
    option_type = "CE" if is_bullish else "PE"

    # Compute target levels
    if is_bullish:
        target_level = body.entry_level + body.profit_target
    else:
        target_level = body.entry_level - body.profit_target

    sl_level = body.stop_loss

    # Walk candles
    outcome = "time_exit"
    exit_level = None
    exit_candle_time = None

    for c in window_candles:
        high = float(c.get("high", 0))
        low = float(c.get("low", 0))

        if is_bullish:
            if sl_level and low <= sl_level:
                outcome = "sl_hit"
                exit_level = sl_level
                exit_candle_time = str(c.get("date", ""))
                break
            if high >= target_level:
                outcome = "target_hit"
                exit_level = target_level
                exit_candle_time = str(c.get("date", ""))
                break
        else:
            if sl_level and high >= sl_level:
                outcome = "sl_hit"
                exit_level = sl_level
                exit_candle_time = str(c.get("date", ""))
                break
            if low <= target_level:
                outcome = "target_hit"
                exit_level = target_level
                exit_candle_time = str(c.get("date", ""))
                break

    if outcome == "time_exit":
        last = window_candles[-1]
        exit_level = float(last.get("close", body.entry_level))
        exit_candle_time = str(last.get("date", ""))

    # Compute P&L
    if is_bullish:
        index_pnl = round((exit_level or body.entry_level) - body.entry_level, 2)
    else:
        index_pnl = round(body.entry_level - (exit_level or body.entry_level), 2)

    # Resolve option symbol
    delta = estimate_delta(body.moneyness, option_type)
    option_info = None
    try:
        option_info = resolve_option_symbol(
            broker, body.underlying, body.entry_level, body.moneyness, option_type
        )
    except Exception:
        pass

    estimated_premium_pnl = round(index_pnl * delta, 2)
    lot_size = option_info["lot_size"] if option_info else 1
    estimated_rupee_pnl = round(estimated_premium_pnl * lot_size, 2)

    # Serialise window candles for chart
    sim_candles = []
    for c in all_candles:
        sim_candles.append({
            "date": str(c.get("date", "")),
            "open": float(c.get("open", 0)),
            "high": float(c.get("high", 0)),
            "low": float(c.get("low", 0)),
            "close": float(c.get("close", 0)),
            "volume": int(c.get("volume", 0)),
        })

    return {
        "outcome": outcome,
        "direction": body.direction,
        "moneyness": body.moneyness,
        "entry_level": body.entry_level,
        "entry_time": body.entry_time,
        "exit_level": exit_level,
        "exit_time": exit_candle_time,
        "target_level": target_level,
        "sl_level": sl_level,
        "index_pnl": index_pnl,
        "delta_used": delta,
        "estimated_premium_pnl": estimated_premium_pnl,
        "estimated_rupee_pnl": estimated_rupee_pnl,
        "option_symbol": option_info,
        "lot_size": lot_size,
        "profit_target_pts": body.profit_target,
        "candles": sim_candles,
    }


class AdaptiveScanRequest(BaseModel):
    symbol: str
    date: Optional[str] = None  # ISO date, None = today


@router.post("/adaptive-scan")
async def adaptive_scan(
    body: AdaptiveScanRequest,
    access_token: str = Depends(get_access_token),
    broker: BrokerClient = Depends(get_broker),
):
    """
    Adaptive Trading Engine scan — detect market state, auto-select strategy,
    score signals, adapt risk. Works live and on historical dates.
    """
    raw_sym = body.symbol.strip().upper()
    normalized = UNDERLYING_MAP.get(raw_sym) or _normalize_symbol(raw_sym)

    token = get_instrument_token(broker, normalized)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")

    now = datetime.now()

    if body.date:
        try:
            target_date = datetime.strptime(body.date, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date format — use YYYY-MM-DD")
        is_historical = target_date.date() < now.date()
    else:
        target_date = now
        is_historical = False

    intraday_from = target_date.replace(hour=9, minute=15, second=0, microsecond=0)
    intraday_to = target_date.replace(hour=15, minute=30, second=0, microsecond=0) if is_historical else now

    intra_candles = []
    try:
        intra_candles = broker.historical_data(token, intraday_from, intraday_to, "5minute")
    except Exception:
        pass

    daily_from = target_date - timedelta(days=10)
    daily_from = daily_from.replace(hour=0, minute=0, second=0, microsecond=0)
    daily_to = target_date.replace(hour=23, minute=59, second=59, microsecond=999999)
    daily_candles = []
    try:
        daily_candles = broker.historical_data(token, daily_from, daily_to, "day")
    except Exception:
        pass

    if not intra_candles:
        raise HTTPException(status_code=400, detail="No intraday data — market may be closed or no data for this date")

    risk_state = get_or_create_state(access_token)
    risk_snap = get_risk_snapshot(access_token)

    result = generate_adaptive_signals(
        candles=intra_candles,
        daily_candles=daily_candles,
        kill_switch_active=risk_state.kill_switch,
        consecutive_losses=risk_state.consecutive_losses,
        daily_pnl=risk_state.realized_pnl_today,
    )

    # Resolve option instruments only for the TOP 3 signals (broker.instruments is heavy)
    oc_name = UNDERLYING_OC_NAME.get(normalized)
    top_signals = result.get("signals", [])[:3]
    resolved_cache: Dict = {}  # cache by (option_type, entry) to avoid duplicate calls
    ltp_symbols: List[str] = []

    if oc_name and top_signals and not is_historical:
        # Fetch instruments once, cache it
        try:
            for sig in top_signals:
                entry = sig.get("entry", 0)
                direction = sig.get("type", "CALL")
                option_type = "CE" if direction == "CALL" else "PE"
                cache_key = option_type  # ATM strike is same for same option_type at same spot
                if cache_key not in resolved_cache and entry > 0:
                    opt_info = resolve_option_symbol(broker, oc_name, entry, "ATM", option_type)
                    resolved_cache[cache_key] = opt_info
                opt = resolved_cache.get(cache_key)
                if opt:
                    sig["option"] = {**opt, "option_type": option_type}
                    ltp_symbols.append(f"{opt['exchange']}:{opt['tradingsymbol']}")
                else:
                    sig["option"] = None
        except Exception:
            pass

        # Batch LTP fetch for resolved options
        if ltp_symbols:
            try:
                unique_syms = list(set(ltp_symbols))
                ltp_data = broker.ltp(unique_syms)
                for sig in top_signals:
                    opt = sig.get("option")
                    if opt and opt.get("tradingsymbol"):
                        key = f"{opt['exchange']}:{opt['tradingsymbol']}"
                        if key in ltp_data:
                            opt["ltp"] = ltp_data[key].get("last_price")
            except Exception:
                pass

    # Mark remaining signals with no option data
    for sig in result.get("signals", []):
        if "option" not in sig:
            sig["option"] = None

    # Add valid_until (signal time + 60 min), status (active/expired), sort: active first, latest first
    _SIGNAL_VALID_MINUTES = 60
    ref_now = now  # Use actual now for status (historical signals are always expired)
    for sig in result.get("signals", []):
        tstr = sig.get("time", "")
        valid_until = None
        try:
            tstr_clean = tstr.replace("+05:30", "").replace("Z", "").strip()
            if tstr_clean and len(tstr_clean) >= 16:
                sig_dt = datetime.fromisoformat(tstr_clean[:19])
                valid_until_dt = sig_dt + timedelta(minutes=_SIGNAL_VALID_MINUTES)
                valid_until = valid_until_dt.isoformat()
                sig["valid_until"] = valid_until
                sig["status"] = "active" if ref_now < valid_until_dt else "expired"
            else:
                sig["valid_until"] = None
                sig["status"] = "expired" if is_historical else "active"
        except Exception:
            sig["valid_until"] = None
            sig["status"] = "expired" if is_historical else "active"

    # Sort: active first, then latest (most recent time) first within each group
    def _signal_sort_key(s):
        expired = (s.get("status") or "expired") == "expired"
        t = s.get("time", "")
        try:
            ts = datetime.fromisoformat(t.replace("+05:30", "").replace("Z", "")[:19]).timestamp()
            return (1 if expired else 0, -ts)  # active first; then by -timestamp (latest first)
        except Exception:
            return (1 if expired else 0, 0)
    result["signals"].sort(key=_signal_sort_key)

    serialisable_candles = []
    for c in intra_candles:
        serialisable_candles.append({
            "date": str(c.get("date", "")),
            "open": float(c.get("open", 0)),
            "high": float(c.get("high", 0)),
            "low": float(c.get("low", 0)),
            "close": float(c.get("close", 0)),
            "volume": int(c.get("volume", 0)),
        })

    return {
        "symbol": normalized,
        "date": body.date or now.strftime("%Y-%m-%d"),
        "is_historical": is_historical,
        "scan_time": now.isoformat(),
        "market_state": result["market_state"],
        "selected_strategies": result["selected_strategies"],
        "signals": result["signals"],
        "kill_switch": result["kill_switch"],
        "risk": risk_snap,
        "candles": serialisable_candles,
        "candle_count": len(intra_candles),
    }


class SimulateAdaptiveRequest(BaseModel):
    symbol: str
    date: str               # ISO date
    signal_time: str        # HH:MM — candle time of the signal
    direction: str          # "CALL" or "PUT"
    entry: float            # index entry level
    stop_loss: float
    target_1: float
    target_2: float
    duration_minutes: int = 60  # simulate for next N minutes


@router.post("/adaptive-simulate")
async def adaptive_simulate(
    body: SimulateAdaptiveRequest,
    broker: BrokerClient = Depends(get_broker),
):
    """
    Simulate an adaptive signal for the next N minutes (default 1hr).
    Walks 5-min candles from signal time, checks SL/T1/T2 hit.
    Also resolves the option instrument and estimates premium P&L.
    """
    raw_sym = body.symbol.strip().upper()
    normalized = UNDERLYING_MAP.get(raw_sym) or _normalize_symbol(raw_sym)

    tok = get_instrument_token(broker, normalized)
    if not tok:
        raise HTTPException(status_code=404, detail="Symbol not found")

    try:
        target_date = datetime.strptime(body.date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format — use YYYY-MM-DD")

    intraday_from = target_date.replace(hour=9, minute=15, second=0, microsecond=0)
    intraday_to = target_date.replace(hour=15, minute=30, second=0, microsecond=0)
    try:
        all_candles = broker.historical_data(tok, intraday_from, intraday_to, "5minute")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to fetch candles: {e}")

    if not all_candles:
        raise HTTPException(status_code=400, detail="No intraday data for this date")

    # Parse signal time
    try:
        sig_h, sig_m = map(int, body.signal_time.split(":"))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Invalid time format — use HH:MM")

    sig_dt = target_date.replace(hour=sig_h, minute=sig_m, second=0, microsecond=0)
    end_dt = sig_dt + timedelta(minutes=body.duration_minutes)
    end_dt = min(end_dt, target_date.replace(hour=15, minute=30))

    # Filter candles in simulation window
    window: list[dict] = []
    for c in all_candles:
        cdt_str = str(c.get("date", ""))
        try:
            cdt = datetime.fromisoformat(cdt_str.replace("+05:30", "").replace("Z", ""))
        except Exception:
            continue
        if sig_dt <= cdt <= end_dt:
            window.append(c)

    if not window:
        raise HTTPException(status_code=400, detail="No candles in the simulation window")

    is_call = body.direction.upper() == "CALL"
    outcome = "time_exit"
    exit_level = None
    exit_time = None
    t1_hit = False
    t1_hit_time = None
    trailing_sl = body.stop_loss

    for c in window:
        h = float(c.get("high", 0))
        lo = float(c.get("low", 0))

        if is_call:
            # T1 check (partial booking)
            if not t1_hit and h >= body.target_1:
                t1_hit = True
                t1_hit_time = str(c.get("date", ""))
                trailing_sl = body.target_1  # move SL to T1

            active_sl = trailing_sl if t1_hit else body.stop_loss

            if lo <= active_sl:
                outcome = "t1_partial_sl" if t1_hit else "sl_hit"
                exit_level = active_sl
                exit_time = str(c.get("date", ""))
                break
            if h >= body.target_2:
                outcome = "target_hit"
                exit_level = body.target_2
                exit_time = str(c.get("date", ""))
                break
        else:
            if not t1_hit and lo <= body.target_1:
                t1_hit = True
                t1_hit_time = str(c.get("date", ""))
                trailing_sl = body.target_1

            active_sl = trailing_sl if t1_hit else body.stop_loss

            if h >= active_sl:
                outcome = "t1_partial_sl" if t1_hit else "sl_hit"
                exit_level = active_sl
                exit_time = str(c.get("date", ""))
                break
            if lo <= body.target_2:
                outcome = "target_hit"
                exit_level = body.target_2
                exit_time = str(c.get("date", ""))
                break

    if outcome == "time_exit":
        last = window[-1]
        exit_level = float(last.get("close", body.entry))
        exit_time = str(last.get("date", ""))

    # Compute index P&L
    if is_call:
        index_pnl = round((exit_level or body.entry) - body.entry, 2)
    else:
        index_pnl = round(body.entry - (exit_level or body.entry), 2)

    # Resolve option instrument
    oc_name = UNDERLYING_OC_NAME.get(normalized)
    option_type = "CE" if is_call else "PE"
    opt_info = None
    delta = estimate_delta("ATM", option_type)
    if oc_name:
        try:
            opt_info = resolve_option_symbol(broker, oc_name, body.entry, "ATM", option_type)
        except Exception:
            pass

    lot_size = opt_info["lot_size"] if opt_info else get_lot_size(oc_name or "NIFTY", "NFO-OPT")
    premium_pnl = round(index_pnl * delta, 2)
    rupee_pnl = round(premium_pnl * lot_size, 2)

    # Partial booking calculation
    if t1_hit and outcome == "t1_partial_sl":
        t1_pts = abs(body.target_1 - body.entry)
        trail_pts = abs((exit_level or body.entry) - body.entry)
        index_pnl = round((t1_pts * 0.5 + trail_pts * 0.5), 2)
        premium_pnl = round(index_pnl * delta, 2)
        rupee_pnl = round(premium_pnl * lot_size, 2)
    elif t1_hit and outcome == "target_hit":
        t1_pts = abs(body.target_1 - body.entry)
        t2_pts = abs(body.target_2 - body.entry)
        index_pnl = round((t1_pts * 0.5 + t2_pts * 0.5), 2)
        premium_pnl = round(index_pnl * delta, 2)
        rupee_pnl = round(premium_pnl * lot_size, 2)

    # Serialise window candles for chart
    sim_candles = []
    for c in all_candles:
        sim_candles.append({
            "date": str(c.get("date", "")),
            "open": float(c.get("open", 0)),
            "high": float(c.get("high", 0)),
            "low": float(c.get("low", 0)),
            "close": float(c.get("close", 0)),
            "volume": int(c.get("volume", 0)),
        })

    return {
        "outcome": outcome,
        "direction": body.direction,
        "entry": body.entry,
        "exit_level": exit_level,
        "exit_time": exit_time,
        "stop_loss": body.stop_loss,
        "target_1": body.target_1,
        "target_2": body.target_2,
        "t1_hit": t1_hit,
        "t1_hit_time": t1_hit_time,
        "index_pnl": index_pnl,
        "delta_used": delta,
        "premium_pnl": premium_pnl,
        "rupee_pnl": rupee_pnl,
        "lot_size": lot_size,
        "option": opt_info,
        "duration_minutes": body.duration_minutes,
        "signal_time": body.signal_time,
        "candles": sim_candles,
    }


class BatchSignal(BaseModel):
    direction: str        # "CALL" or "PUT"
    entry: float
    stop_loss: float
    target_1: float
    target_2: float
    signal_time: str      # HH:MM
    strategy: str = ""
    score: int = 0


class BatchSimulateRequest(BaseModel):
    symbol: str
    date: str
    signals: List[BatchSignal]
    duration_minutes: int = 60


def _simulate_one_signal(
    all_candles: list[dict],
    target_date: datetime,
    sig: BatchSignal,
    duration_minutes: int,
) -> dict:
    """Simulate a single signal against the candle set. Returns result dict."""
    try:
        sig_h, sig_m = map(int, sig.signal_time.split(":"))
    except (ValueError, AttributeError):
        return {"outcome": "error", "error": "bad time"}

    sig_dt = target_date.replace(hour=sig_h, minute=sig_m, second=0, microsecond=0)
    end_dt = sig_dt + timedelta(minutes=duration_minutes)
    end_dt = min(end_dt, target_date.replace(hour=15, minute=30))

    window: list[dict] = []
    for c in all_candles:
        cdt_str = str(c.get("date", ""))
        try:
            cdt = datetime.fromisoformat(cdt_str.replace("+05:30", "").replace("Z", ""))
        except Exception:
            continue
        if sig_dt <= cdt <= end_dt:
            window.append(c)

    if not window:
        return {"outcome": "no_data", "signal_time": sig.signal_time, "direction": sig.direction}

    is_call = sig.direction.upper() == "CALL"
    outcome = "time_exit"
    exit_level = None
    exit_time = None
    t1_hit = False
    trailing_sl = sig.stop_loss

    for c in window:
        h = float(c.get("high", 0))
        lo = float(c.get("low", 0))

        if is_call:
            if not t1_hit and h >= sig.target_1:
                t1_hit = True
                trailing_sl = sig.target_1
            active_sl = trailing_sl if t1_hit else sig.stop_loss
            if lo <= active_sl:
                outcome = "t1_partial_sl" if t1_hit else "sl_hit"
                exit_level = active_sl
                exit_time = str(c.get("date", ""))
                break
            if h >= sig.target_2:
                outcome = "target_hit"
                exit_level = sig.target_2
                exit_time = str(c.get("date", ""))
                break
        else:
            if not t1_hit and lo <= sig.target_1:
                t1_hit = True
                trailing_sl = sig.target_1
            active_sl = trailing_sl if t1_hit else sig.stop_loss
            if h >= active_sl:
                outcome = "t1_partial_sl" if t1_hit else "sl_hit"
                exit_level = active_sl
                exit_time = str(c.get("date", ""))
                break
            if lo <= sig.target_2:
                outcome = "target_hit"
                exit_level = sig.target_2
                exit_time = str(c.get("date", ""))
                break

    if outcome == "time_exit":
        last = window[-1]
        exit_level = float(last.get("close", sig.entry))
        exit_time = str(last.get("date", ""))

    # Points P&L
    if is_call:
        pts = round((exit_level or sig.entry) - sig.entry, 2)
    else:
        pts = round(sig.entry - (exit_level or sig.entry), 2)

    # Adjust for partial booking
    if t1_hit and outcome == "t1_partial_sl":
        t1_pts = abs(sig.target_1 - sig.entry)
        trail_pts = abs((exit_level or sig.entry) - sig.entry)
        pts = round(t1_pts * 0.5 + trail_pts * 0.5, 2)
    elif t1_hit and outcome == "target_hit":
        t1_pts = abs(sig.target_1 - sig.entry)
        t2_pts = abs(sig.target_2 - sig.entry)
        pts = round(t1_pts * 0.5 + t2_pts * 0.5, 2)

    is_win = outcome == "target_hit" or (outcome == "t1_partial_sl" and pts > 0)

    return {
        "direction": sig.direction,
        "strategy": sig.strategy,
        "score": sig.score,
        "signal_time": sig.signal_time,
        "entry": sig.entry,
        "exit_level": exit_level,
        "exit_time": exit_time,
        "stop_loss": sig.stop_loss,
        "target_1": sig.target_1,
        "target_2": sig.target_2,
        "outcome": outcome,
        "t1_hit": t1_hit,
        "points": pts,
        "is_win": is_win,
    }


@router.post("/adaptive-batch-simulate")
async def adaptive_batch_simulate(
    body: BatchSimulateRequest,
    broker: BrokerClient = Depends(get_broker),
):
    """
    Simulate ALL adaptive signals at once for a given date and duration.
    Returns per-trade results + aggregated P&L summary.
    """
    raw_sym = body.symbol.strip().upper()
    normalized = UNDERLYING_MAP.get(raw_sym) or _normalize_symbol(raw_sym)

    tok = get_instrument_token(broker, normalized)
    if not tok:
        raise HTTPException(status_code=404, detail="Symbol not found")

    try:
        target_date = datetime.strptime(body.date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format")

    intraday_from = target_date.replace(hour=9, minute=15, second=0, microsecond=0)
    intraday_to = target_date.replace(hour=15, minute=30, second=0, microsecond=0)
    try:
        all_candles = broker.historical_data(tok, intraday_from, intraday_to, "5minute")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

    if not all_candles:
        raise HTTPException(status_code=400, detail="No data for this date")

    trades = []
    for sig in body.signals:
        result = _simulate_one_signal(all_candles, target_date, sig, body.duration_minutes)
        trades.append(result)

    # Aggregate
    wins = [t for t in trades if t.get("is_win")]
    losses = [t for t in trades if not t.get("is_win") and t.get("outcome") != "no_data" and t.get("outcome") != "error"]
    valid = [t for t in trades if t.get("outcome") not in ("no_data", "error")]
    total_pts = sum(t.get("points", 0) for t in valid)
    win_pts = sum(t.get("points", 0) for t in wins)
    loss_pts = sum(t.get("points", 0) for t in losses)

    # Estimate rupee P&L (use lot size for underlying)
    oc_name = UNDERLYING_OC_NAME.get(normalized, "NIFTY")
    lot_size = get_lot_size(oc_name, "NFO-OPT")
    delta = 0.5  # ATM delta approximation
    est_rupee_pnl = round(total_pts * delta * lot_size, 2)

    return {
        "symbol": normalized,
        "date": body.date,
        "duration_minutes": body.duration_minutes,
        "total_signals": len(body.signals),
        "simulated": len(valid),
        "trades": trades,
        "summary": {
            "total_points": round(total_pts, 2),
            "win_count": len(wins),
            "loss_count": len(losses),
            "win_points": round(win_pts, 2),
            "loss_points": round(loss_pts, 2),
            "win_rate": round(len(wins) / len(valid) * 100, 1) if valid else 0,
            "avg_win_pts": round(win_pts / len(wins), 2) if wins else 0,
            "avg_loss_pts": round(loss_pts / len(losses), 2) if losses else 0,
            "target_hit_count": sum(1 for t in valid if t["outcome"] == "target_hit"),
            "sl_hit_count": sum(1 for t in valid if t["outcome"] == "sl_hit"),
            "t1_partial_count": sum(1 for t in valid if t["outcome"] == "t1_partial_sl"),
            "time_exit_count": sum(1 for t in valid if t["outcome"] == "time_exit"),
            "lot_size": lot_size,
            "est_rupee_pnl": est_rupee_pnl,
        },
    }


@router.get("/insights/{symbol}")
async def get_insights(
    symbol: str,
    broker: BrokerClient = Depends(get_broker),
):
    """Get AI insights: factors, future trends, market news context for symbol."""
    normalized = _normalize_symbol(symbol)
    token = get_instrument_token(broker, symbol)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")
    to_dt = datetime.now()
    from_dt = to_dt - timedelta(days=365)
    from_dt = from_dt.replace(hour=0, minute=0, second=0, microsecond=0)
    to_dt = to_dt.replace(hour=23, minute=59, second=59, microsecond=999999)
    quote_data = {}
    try:
        data = broker.quote(normalized)
        if normalized in data:
            quote_data = dict(data[normalized])
    except Exception:
        pass
    try:
        candles = broker.historical_data(token, from_dt, to_dt, "day")
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
    if not candles:
        raise HTTPException(status_code=404, detail="No historical data")
    highs = [c["high"] for c in candles]
    lows = [c["low"] for c in candles]
    week_52 = {"high": max(highs) if highs else None, "low": min(lows) if lows else None}
    insights = get_insights_and_news(normalized, quote_data, candles, week_52)
    return {"symbol": normalized, "insights": insights}
