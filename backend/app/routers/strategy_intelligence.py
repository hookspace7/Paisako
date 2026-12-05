"""Strategy engine REST: config, CRUD strategies, evaluate, backtest."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth.dependencies import get_access_token, get_broker
from app.broker import BrokerClient
from app.services.ai_service import validate_trading_signal
from app.services.backtest_engine import run_backtest, strategy_requires_pcr
from app.services.instrument_service import get_instrument_token, _normalize_symbol
from app.services.option_chain_service import build_option_chain_summary
from app.services.risk_engine import RiskProfile, get_or_create_state, get_risk_snapshot, set_profile
from app.services.strategy_engine import (
    EXAMPLE_STRATEGIES,
    _TRADE_SYM_UNSET,
    delete_user_strategy,
    get_runtime_config,
    list_user_strategies,
    run_evaluation,
    save_user_strategy,
    set_runtime_config,
)
from app.services import data_store

_logger = logging.getLogger(__name__)

router = APIRouter()


def _infer_underlying_from_key(price_key: str) -> Optional[str]:
    u = price_key.upper().replace(" ", "")
    if ("BANK" in u and "NIFTY" in u) or "NIFTYBANK" in u:
        return "BANKNIFTY"
    if "NIFTY" in u:
        return "NIFTY"
    if "SENSEX" in u:
        return "SENSEX"
    if "FIN" in u and "NIFTY" in u:
        return "FINNIFTY"
    if "MIDCAP" in u or "MIDCP" in u:
        return "MIDCPNIFTY"
    return None


class RuntimePatch(BaseModel):
    execution_mode: Optional[str] = None
    enabled_strategy_ids: Optional[List[str]] = None
    use_builtin: Optional[bool] = None
    auto_trade_quantity: Optional[int] = None
    auto_product: Optional[str] = None
    trade_symbol: Optional[str] = None
    risk_profile: Optional[str] = Field(
        None,
        description="CONSERVATIVE, MODERATE, AGGRESSIVE",
    )


class EvaluateBody(BaseModel):
    symbol: str = Field(..., description="Symbol or NSE:RELIANCE")
    interval: str = Field("day", description="Historical interval")


VALID_BT_INTERVALS = (
    "minute",
    "3minute",
    "5minute",
    "10minute",
    "15minute",
    "30minute",
    "60minute",
    "day",
)


class BacktestBody(BaseModel):
    symbol: str = Field(..., description="e.g. NSE:NIFTY 50 or RELIANCE")
    strategy: Dict[str, Any]
    interval: str = Field("day", description="Historical interval")
    from_date: Optional[str] = Field(None, description="Start date YYYY-MM-DD (inclusive)")
    to_date: Optional[str] = Field(None, description="End date YYYY-MM-DD (inclusive); defaults to today")
    days: Optional[int] = Field(None, ge=7, le=365 * 10, description="If from/to omitted: look back this many days from today")
    initial_equity: float = Field(100_000.0, ge=1_000)
    risk_per_trade_pct: float = Field(1.0, ge=0.1, le=100)
    slippage_bps: float = Field(0.0, ge=0, le=500)
    brokerage_pct_round_trip: float = Field(0.0, ge=0, le=5, description="Total % round-trip, split across entry/exit legs")


class SaveStrategyBody(BaseModel):
    strategy: Dict[str, Any]


class AiValidateBody(BaseModel):
    signal: Dict[str, Any]
    notes: str = ""


@router.get("/config")
async def strategy_config(access_token: str = Depends(get_access_token)):
    return {
        "runtime": get_runtime_config(access_token),
        "risk": get_risk_snapshot(access_token),
    }


@router.patch("/config")
async def patch_strategy_config(
    body: RuntimePatch,
    access_token: str = Depends(get_access_token),
):
    if body.risk_profile is not None:
        try:
            rp = RiskProfile(body.risk_profile.upper())
            set_profile(access_token, rp)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail="risk_profile must be CONSERVATIVE, MODERATE, or AGGRESSIVE",
            )
    patch = body.model_dump(exclude_unset=True)
    ts_arg: object = _TRADE_SYM_UNSET
    if "trade_symbol" in patch:
        ts = patch["trade_symbol"]
        ts_arg = None if ts is None else str(ts).strip() or None
    runtime = set_runtime_config(
        access_token,
        execution_mode=body.execution_mode,
        enabled_strategy_ids=body.enabled_strategy_ids,
        use_builtin=body.use_builtin,
        auto_trade_quantity=body.auto_trade_quantity,
        auto_product=body.auto_product,
        trade_symbol=ts_arg,
    )
    return {"runtime": runtime, "risk": get_risk_snapshot(access_token)}


@router.get("/strategies")
async def list_strategies(access_token: str = Depends(get_access_token)):
    return {
        "builtin": EXAMPLE_STRATEGIES,
        "user": list_user_strategies(access_token),
        "runtime": get_runtime_config(access_token),
    }


@router.post("/strategies")
async def upsert_strategy(
    body: SaveStrategyBody,
    access_token: str = Depends(get_access_token),
):
    saved = save_user_strategy(access_token, body.strategy)
    return {"strategy": saved}


@router.delete("/strategies/{strategy_id}")
async def remove_strategy(strategy_id: str, access_token: str = Depends(get_access_token)):
    ok = delete_user_strategy(access_token, strategy_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Strategy not found")
    return {"deleted": True, "id": strategy_id}


@router.post("/evaluate")
async def evaluate_strategies(
    body: EvaluateBody,
    access_token: str = Depends(get_access_token),
    broker: BrokerClient = Depends(get_broker),
):
    token = get_instrument_token(broker, body.symbol)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")
    to_dt = datetime.now()
    from_dt = to_dt - timedelta(days=180)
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
    if not candles or len(candles) < 25:
        raise HTTPException(status_code=400, detail="Insufficient historical candles")

    normalized = _normalize_symbol(body.symbol)
    price_key = normalized
    und = _infer_underlying_from_key(price_key)
    opt_summary = None
    if und:
        try:
            opt_summary = build_option_chain_summary(broker, und, max_strikes=12)
        except Exception:
            opt_summary = None

    try:
        ltp_row = broker.quote([normalized])
    except Exception:
        ltp_row = {}
    live_price = None
    if isinstance(ltp_row, dict) and ltp_row:
        qk = ltp_row.get(normalized) or next(iter(ltp_row.values()), None)
        if isinstance(qk, dict):
            live_price = qk.get("last_price") or qk.get("ohlc", {}).get("close")
    if live_price is None:
        live_price = float(candles[-1]["close"])

    sym_label = price_key.split(":")[-1] if ":" in price_key else price_key
    st = get_or_create_state(access_token)
    signals = run_evaluation(
        access_token,
        sym_label,
        float(live_price),
        candles,
        opt_summary,
        risk_profile_for_levels=st.profile,
    )
    return {"symbol": sym_label, "live_price": live_price, "signals": signals}


def _parse_backtest_range(body: BacktestBody) -> tuple[datetime, datetime]:
    now = datetime.now()
    if body.from_date and body.to_date:
        try:
            from_dt = datetime.strptime(body.from_date.strip()[:10], "%Y-%m-%d")
            to_dt = datetime.strptime(body.to_date.strip()[:10], "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="from_date and to_date must be YYYY-MM-DD")
        if from_dt > to_dt:
            raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")
        if body.interval == "day":
            from_dt = from_dt.replace(hour=0, minute=0, second=0, microsecond=0)
            to_dt = to_dt.replace(hour=23, minute=59, second=59, microsecond=999999)
        else:
            from_dt = from_dt.replace(hour=9, minute=15, second=0, microsecond=0)
            to_dt = to_dt.replace(hour=15, minute=30, second=0, microsecond=0)
        return from_dt, to_dt

    if body.from_date or body.to_date:
        raise HTTPException(
            status_code=400,
            detail="Provide both from_date and to_date, or neither and use days (default 365)",
        )

    days = body.days or 365
    to_dt = now
    from_dt = to_dt - timedelta(days=days)
    if body.interval == "day":
        from_dt = from_dt.replace(hour=0, minute=0, second=0, microsecond=0)
        to_dt = to_dt.replace(hour=23, minute=59, second=59, microsecond=999999)
    else:
        from_dt = from_dt.replace(hour=9, minute=15, second=0, microsecond=0)
        to_dt = to_dt.replace(hour=15, minute=30, second=0, microsecond=0)
    return from_dt, to_dt


@router.post("/backtest")
async def backtest_strategy(
    body: BacktestBody,
    broker: BrokerClient = Depends(get_broker),
):
    if body.interval not in VALID_BT_INTERVALS:
        raise HTTPException(
            status_code=400,
            detail=f"interval must be one of {VALID_BT_INTERVALS}",
        )
    if strategy_requires_pcr(body.strategy):
        return {
            "symbol": _normalize_symbol(body.symbol).split(":")[-1],
            "interval": body.interval,
            "from_date": "",
            "to_date": "",
            "bars": 0,
            "supported": False,
            "error": (
                "This strategy uses PCR (option-chain OI). Historical PCR is not available in backtest — "
                "use live evaluation or supply OI history."
            ),
            "trade_log": [],
        }
    token = get_instrument_token(broker, body.symbol)
    if not token:
        raise HTTPException(status_code=404, detail="Symbol not found")
    from_dt, to_dt = _parse_backtest_range(body)

    try:
        candles = data_store.get_candles_for_backtest(
            broker,
            body.symbol,
            body.interval,
            from_dt.strftime("%Y-%m-%d %H:%M:%S"),
            to_dt.strftime("%Y-%m-%d %H:%M:%S"),
            auto_fetch=True,
        )
    except Exception:
        _logger.info("Local store miss for %s, falling back to direct fetch", body.symbol)
        candles = []

    if not candles:
        try:
            candles = broker.historical_data(token, from_dt, to_dt, body.interval)
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))

    if not candles:
        raise HTTPException(status_code=400, detail="No candles returned for this range — try wider dates or day interval")
    result = run_backtest(
        candles,
        body.strategy,
        initial_equity=body.initial_equity,
        risk_per_trade_pct=body.risk_per_trade_pct,
        slippage_bps=body.slippage_bps,
        brokerage_pct_round_trip=body.brokerage_pct_round_trip,
    )
    sym = _normalize_symbol(body.symbol)
    label = sym.split(":")[-1] if ":" in sym else sym
    return {
        "symbol": label,
        "interval": body.interval,
        "from_date": from_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "to_date": to_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "bars": len(candles),
        **result,
    }


@router.post("/ai-validate")
async def ai_validate_signal_endpoint(
    body: AiValidateBody,
    _session: str = Depends(get_access_token),
):
    out = validate_trading_signal(body.signal, notes=body.notes)
    return out
