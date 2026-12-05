"""Verified trader discovery and follow APIs."""
from __future__ import annotations

import logging
from typing import Any, Optional
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.auth.dependencies import get_broker, get_current_user
from app.auth.session import get_session_payload
from app.services.user_service import list_linked_broker_codes
from app.broker import BrokerClient
from app.services.copy_trading_service import DEFAULT_HOST_USER_ID, copy_overview, sync_host_trades
from app.services.host_performance_service import host_performance_overview
from app.errors import broker_error
from app.services.social_trading_service import (
    active_paper_copy,
    broker_catalog,
    follow_trader,
    get_trader,
    list_following,
    list_host_subscribers,
    list_traders,
    start_paper_copy,
    unfollow_trader,
)

router = APIRouter()
logger = logging.getLogger(__name__)


class PaperCopyRequest(BaseModel):
    host: str
    capital: float = Field(default=100000, gt=0, le=1000000000, allow_inf_nan=False)
    risk: float = Field(default=1, gt=0, le=100, allow_inf_nan=False)
    leverage: float = Field(default=3, ge=1, le=100, allow_inf_nan=False)


class RetriggerCopyRequest(BaseModel):
    request_id: UUID
    trade_id: Optional[str] = Field(default=None, min_length=1)
    symbol: Optional[str] = Field(default=None, min_length=1, max_length=100)
    side: Optional[Literal["BUY", "SELL"]] = None


@router.post("/host/retrigger-copy")
def retrigger_host_copy(body: RetriggerCopyRequest, user=Depends(get_current_user), broker: BrokerClient = Depends(get_broker)):
    if user.get("role") != "host":
        raise HTTPException(status_code=403, detail="Only hosts can retrigger copying.")
    if not ((body.trade_id and not body.symbol and not body.side) or (not body.trade_id and body.symbol and body.side)):
        raise HTTPException(status_code=422, detail="Select a published trade or an ongoing position.")
    from app.services.copy_retrigger_service import retrigger_copy
    try:
        return retrigger_copy(user["app_user_id"], str(body.request_id), broker, trade_id=body.trade_id, symbol=body.symbol, side=body.side)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Could not verify the position or send notifications. Retry this request.") from exc


@router.get("/discover")
async def discover_traders(
    risk: Optional[str] = Query(default=None),
    market: Optional[str] = Query(default=None),
    sort: str = Query(default="TOP_RATED"),
):
    return {"traders": list_traders(risk=risk, market=market, sort=sort), "sort": sort}


@router.get("/traders/{username}")
async def trader_profile(username: str):
    trader = get_trader(username)
    if not trader:
        raise HTTPException(status_code=404, detail="Trader not found")
    return {"trader": trader}


@router.post("/traders/{username}/follow")
async def follow_host(username: str, user=Depends(get_current_user)):
    if user.get("role") == "host":
        raise HTTPException(status_code=400, detail="Hosts cannot follow other hosts from this account.")
    try:
        return follow_trader(username, user["app_user_id"])
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete("/traders/{username}/follow")
async def unfollow_host(username: str, user=Depends(get_current_user)):
    try:
        return unfollow_trader(username, user["app_user_id"])
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/me/following")
async def my_following(user=Depends(get_current_user)):
    return {"traders": list_following(user["app_user_id"])}


@router.post("/paper-copy")
async def create_paper_copy(body: PaperCopyRequest, user=Depends(get_current_user)):
    if user.get("role") == "host":
        raise HTTPException(status_code=400, detail="Paper copy is for subscriber accounts.")
    try:
        return start_paper_copy(user["app_user_id"], body.host, body.capital, body.risk, body.leverage)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/paper-copy")
async def get_paper_copy(user=Depends(get_current_user)):
    return {"session": active_paper_copy(user["app_user_id"])}


@router.get("/brokers")
async def brokers(request: Request):
    payload = get_session_payload(request) or {}
    linked = list_linked_broker_codes(str(payload["app_user_id"])) if payload.get("app_user_id") else []
    if payload.get("broker") == "delta":
        linked.append("DELTA_EXCHANGE")
    if payload.get("broker") == "kite":
        linked.append("KITE")
    return {"brokers": broker_catalog(linked)}


@router.get("/copy/overview")
async def copy_trading_overview(user=Depends(get_current_user)):
    host_id = user["app_user_id"] if user.get("role") == "host" else DEFAULT_HOST_USER_ID
    overview = copy_overview(host_user_id=host_id)
    overview["followers"] = list_host_subscribers(host_id)
    return overview


def _open_positions(raw: Any) -> list[dict[str, Any]]:
    if isinstance(raw, list):
        source = raw
    elif isinstance(raw, dict):
        source = raw.get("net") or raw.get("day") or raw.get("positions") or raw.get("result") or []
        if isinstance(source, dict):
            source = list(source.values())
    else:
        source = []
    positions: list[dict[str, Any]] = []
    for pos in source if isinstance(source, list) else []:
        if not isinstance(pos, dict):
            continue
        qty = float(pos.get("quantity") or pos.get("size") or pos.get("net_quantity") or 0)
        if not qty:
            continue
        positions.append(
            {
                "symbol": str(pos.get("tradingsymbol") or pos.get("symbol") or pos.get("product_symbol") or ""),
                "quantity": qty,
                "side": "BUY" if qty > 0 else "SELL",
                "entryPrice": float(pos.get("entry_price") or pos.get("average_price") or 0) or None,
                "ltp": float(pos.get("last_price") or pos.get("mark_price") or pos.get("ltp") or 0),
                "unrealizedPnl": float(pos.get("pnl") or pos.get("unrealized_pnl") or pos.get("unrealised_pnl") or 0),
                "realizedPnl": float(pos.get("realised_pnl") or pos.get("realized_pnl") or 0),
            }
        )
    return positions


@router.get("/host/desk")
async def host_desk(request: Request, user=Depends(get_current_user)):
    if user.get("role") != "host":
        raise HTTPException(status_code=403, detail="This desk is for host accounts.")
    host_id = user["app_user_id"]
    overview = copy_overview(host_user_id=host_id)
    positions = _open_positions(overview.get("hostMetrics", {}).get("latestPositions") or {})
    payload = get_session_payload(request) or {}
    if payload.get("broker"):
        try:
            broker = get_broker(request)
            positions = _open_positions(broker.positions()) or positions
        except HTTPException:
            pass
    open_pnl = sum(item["unrealizedPnl"] for item in positions)
    realized = float((overview.get("hostMetrics") or {}).get("realizedPnl") or 0) + sum(
        item["realizedPnl"] for item in positions
    )
    return {
        **overview,
        "followers": list_host_subscribers(host_id),
        "openPositions": positions,
        "profit": {"openPnl": open_pnl, "realizedPnl": realized, "totalPnl": open_pnl + realized},
    }


@router.get("/host/performance")
async def host_performance(
    days: int = Query(default=30, ge=7, le=365),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=5, le=25),
    user=Depends(get_current_user),
):
    if user.get("role") != "host":
        raise HTTPException(status_code=403, detail="Performance analytics are for host accounts.")
    try:
        return host_performance_overview(user["app_user_id"], days=days, page=page, page_size=page_size)
    except Exception as exc:
        logger.exception("Host performance read failed for user %s", user["app_user_id"])
        raise HTTPException(
            status_code=503,
            detail="Performance data is temporarily unavailable. Your broker records are unchanged; retry shortly.",
            headers={"X-Error-Code": "PERFORMANCE_UNAVAILABLE", "X-Error-Action": "RETRY"},
        ) from exc


@router.post("/copy/sync-host-trades")
async def sync_copy_trades(user=Depends(get_current_user), broker: BrokerClient = Depends(get_broker)):
    if user.get("role") != "host":
        raise HTTPException(status_code=403, detail="Only hosts can sync published fills.")
    try:
        trades = broker.trades()
        orders = broker.orders()
        positions = broker.positions()
        margins = broker.margins()
        profile = broker.profile()
        orders_history = broker.orders_history() if hasattr(broker, "orders_history") else []
        wallet_transactions = broker.wallet_transactions() if hasattr(broker, "wallet_transactions") else []
        result = sync_host_trades(
            trades if isinstance(trades, list) else [],
            host_user_id=user["app_user_id"],
            orders=orders if isinstance(orders, list) else [],
            positions=positions,
            margins=margins,
            profile=profile if isinstance(profile, dict) else {},
            orders_history=orders_history if isinstance(orders_history, list) else [],
            wallet_transactions=wallet_transactions if isinstance(wallet_transactions, list) else [],
        )
        return {"status": "SYNCED", **result, "overview": copy_overview(host_user_id=user["app_user_id"])}
    except Exception as exc:
        status_code, message, code, action = broker_error(exc)
        logger.warning("Delta host sync failed for user %s: %s", user["app_user_id"], exc)
        headers = {"X-Error-Code": code}
        if action:
            headers["X-Error-Action"] = action
        raise HTTPException(status_code=status_code, detail=message, headers=headers) from exc
