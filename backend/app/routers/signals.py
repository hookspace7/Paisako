"""Algo trading signals - breakout-based automation."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth.dependencies import get_access_token, get_broker
from app.broker import BrokerClient
from app.services.signal_service import (
    SignalCondition,
    SignalAction,
    create_signal as svc_create,
    list_signals as svc_list,
    list_pending_notifications as svc_pending,
    get_signal as svc_get,
    patch_signal as svc_patch_signal,
    delete_signal as svc_delete,
    dismiss_trigger as svc_dismiss_trigger,
    execute_pending_trade as svc_execute_pending,
)

router = APIRouter()


class CreateSignalRequest(BaseModel):
    symbol: str  # Symbol to watch for trigger
    condition: str  # above, below
    trigger_price: float
    action: str  # BUY, SELL
    quantity: int
    product: str = "MIS"
    order_type: str = "MARKET"
    trade_symbol: Optional[str] = None  # Symbol to trade (defaults to symbol)
    limit_price: Optional[float] = None  # For LIMIT orders
    stop_loss: Optional[float] = None  # Stop loss price
    stop_loss_amount: Optional[float] = None  # Exit if loss exceeds this amount
    target_profit: Optional[float] = None
    expiry_type: Optional[str] = None  # "Weekly" | "Monthly"
    strategy_type: Optional[str] = None  # intraday | positional
    entry_time: Optional[str] = None  # HH:MM
    exit_time: Optional[str] = None  # HH:MM
    strategy_market: Optional[str] = None  # UI segment key
    signal_mode: Optional[str] = None  # simple | leg
    execution_mode: Optional[str] = None  # auto | manual (leg only)


@router.get("/pending-triggers")
def pending_triggers(access_token: str = Depends(get_access_token)):
    """Signals with condition met, waiting for dismiss or manual execute."""
    return {"signals": svc_pending(access_token)}


@router.get("/")
def list_signals(access_token: str = Depends(get_access_token)):
    """List all signals for the current user."""
    return {"signals": svc_list(access_token)}


@router.post("/")
def create_signal(
    body: CreateSignalRequest,
    access_token: str = Depends(get_access_token),
):
    """Create a new breakout signal."""
    smode = (body.signal_mode or "leg").lower()
    is_simple = smode == "simple"
    if not is_simple and body.quantity < 1:
        raise HTTPException(status_code=400, detail="quantity must be positive")
    qty = 1 if is_simple else body.quantity
    cond = SignalCondition.ABOVE if body.condition.lower() == "above" else SignalCondition.BELOW
    act = SignalAction.BUY if body.action.upper() == "BUY" else SignalAction.SELL
    sig = svc_create(
        access_token=access_token,
        symbol=body.symbol,
        condition=cond,
        trigger_price=body.trigger_price,
        action=act,
        quantity=qty,
        product=body.product,
        order_type=body.order_type,
        trade_symbol=body.trade_symbol,
        limit_price=body.limit_price,
        stop_loss=body.stop_loss,
        stop_loss_amount=body.stop_loss_amount,
        target_profit=body.target_profit,
        expiry_type=body.expiry_type,
        strategy_type=body.strategy_type,
        entry_time=body.entry_time,
        exit_time=body.exit_time,
        strategy_market=body.strategy_market,
        signal_mode=body.signal_mode or "leg",
        execution_mode=body.execution_mode or "auto",
    )
    return {"signal": sig, "message": "Signal created. Will execute when price condition is met."}


@router.post("/{signal_id}/dismiss-trigger")
def dismiss_trigger_route(signal_id: str, access_token: str = Depends(get_access_token)):
    """Clear top notification / pending trigger state."""
    sig = svc_dismiss_trigger(access_token, signal_id)
    if not sig:
        raise HTTPException(status_code=404, detail="Signal not found")
    return {"signal": sig, "status": "dismissed"}


@router.post("/{signal_id}/execute-trade")
def execute_trade_route(
    signal_id: str,
    access_token: str = Depends(get_access_token),
    broker: BrokerClient = Depends(get_broker),
):
    """Execute pending manual leg trade."""
    result = svc_execute_pending(access_token, signal_id, broker)
    if not result:
        raise HTTPException(
            status_code=400,
            detail="Cannot execute: signal not found, not a manual leg, or not pending",
        )
    return result


@router.get("/{signal_id}")
def get_signal(signal_id: str, access_token: str = Depends(get_access_token)):
    """Get a signal by ID."""
    sig = svc_get(access_token, signal_id)
    if not sig:
        raise HTTPException(status_code=404, detail="Signal not found")
    return {"signal": sig}


class PatchSignalRequest(BaseModel):
    enabled: Optional[bool] = None
    trigger_price: Optional[float] = None


@router.patch("/{signal_id}")
def patch_signal_route(
    signal_id: str,
    body: PatchSignalRequest,
    access_token: str = Depends(get_access_token),
):
    """Enable/disable and/or update trigger price (e.g. drag on chart)."""
    if body.enabled is None and body.trigger_price is None:
        raise HTTPException(status_code=400, detail="Provide enabled and/or trigger_price")
    if body.trigger_price is not None and body.trigger_price <= 0:
        raise HTTPException(status_code=400, detail="trigger_price must be positive")
    sig = svc_patch_signal(
        access_token,
        signal_id,
        enabled=body.enabled,
        trigger_price=body.trigger_price,
    )
    if not sig:
        raise HTTPException(status_code=404, detail="Signal not found")
    return {"signal": sig}


@router.delete("/{signal_id}")
def delete_signal(signal_id: str, access_token: str = Depends(get_access_token)):
    """Delete a signal."""
    if not svc_delete(access_token, signal_id):
        raise HTTPException(status_code=404, detail="Signal not found")
    return {"status": "deleted"}
