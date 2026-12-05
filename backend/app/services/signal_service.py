"""Algo trading signals - breakout-based automation."""
import hashlib
from typing import Optional, List, Any, Dict, TYPE_CHECKING
from enum import Enum
from pydantic import BaseModel

from app.services.instrument_service import _normalize_symbol

if TYPE_CHECKING:
    from app.broker import BrokerClient


class SignalCondition(str, Enum):
    ABOVE = "above"
    BELOW = "below"


class SignalAction(str, Enum):
    BUY = "BUY"
    SELL = "SELL"


class TradingSignal(BaseModel):
    id: str
    symbol: str  # Symbol to watch for trigger
    condition: SignalCondition
    trigger_price: float
    action: SignalAction
    quantity: int
    product: str = "MIS"
    order_type: str = "MARKET"
    enabled: bool = True
    trade_symbol: Optional[str] = None  # Symbol to trade when triggered (defaults to symbol)
    limit_price: Optional[float] = None  # For LIMIT orders
    stop_loss: Optional[float] = None  # Stop loss price
    stop_loss_amount: Optional[float] = None  # Exit if loss exceeds this amount
    target_profit: Optional[float] = None  # Target profit price
    expiry_type: Optional[str] = None  # "Weekly" | "Monthly" - for options display
    strategy_type: Optional[str] = None  # "intraday" | "positional"
    entry_time: Optional[str] = None  # HH:MM (IST)
    exit_time: Optional[str] = None  # HH:MM (IST)
    strategy_market: Optional[str] = None  # UI category
    signal_mode: str = "leg"  # "simple" = notify only; "leg" = attached trade
    execution_mode: str = "auto"  # "auto" | "manual" (only for leg; simple always notify-only)
    pending_notification: bool = False

    class Config:
        extra = "allow"


def _user_key(access_token: str) -> str:
    return hashlib.sha256(access_token.encode()).hexdigest()[:16]


_user_signals: dict = {}
_id_counter = 0


def _next_id() -> str:
    global _id_counter
    _id_counter += 1
    return f"sig_{_id_counter}"


def create_signal(
    access_token: str,
    symbol: str,
    condition: SignalCondition,
    trigger_price: float,
    action: SignalAction,
    quantity: int,
    product: str = "MIS",
    order_type: str = "MARKET",
    trade_symbol: Optional[str] = None,
    limit_price: Optional[float] = None,
    stop_loss: Optional[float] = None,
    stop_loss_amount: Optional[float] = None,
    target_profit: Optional[float] = None,
    expiry_type: Optional[str] = None,
    strategy_type: Optional[str] = None,
    entry_time: Optional[str] = None,
    exit_time: Optional[str] = None,
    strategy_market: Optional[str] = None,
    signal_mode: str = "leg",
    execution_mode: str = "auto",
) -> TradingSignal:
    uk = _user_key(access_token)
    if uk not in _user_signals:
        _user_signals[uk] = {}
    sm = (signal_mode or "leg").lower()
    if sm not in ("simple", "leg"):
        sm = "leg"
    ex = (execution_mode or "auto").lower()
    if ex not in ("auto", "manual"):
        ex = "auto"
    if sm == "simple":
        ex = "manual"
    sig = TradingSignal(
        id=_next_id(),
        symbol=symbol,
        condition=condition,
        trigger_price=trigger_price,
        action=action,
        quantity=quantity,
        product=product,
        order_type=order_type,
        trade_symbol=trade_symbol or symbol,
        limit_price=limit_price,
        stop_loss=stop_loss,
        stop_loss_amount=stop_loss_amount,
        target_profit=target_profit,
        expiry_type=expiry_type,
        strategy_type=strategy_type,
        entry_time=entry_time,
        exit_time=exit_time,
        strategy_market=strategy_market,
        signal_mode=sm,
        execution_mode=ex,
        pending_notification=False,
    )
    _user_signals[uk][sig.id] = sig
    return sig


def list_signals(access_token: str) -> List[TradingSignal]:
    uk = _user_key(access_token)
    return list(_user_signals.get(uk, {}).values())


def list_pending_notifications(access_token: str) -> List[TradingSignal]:
    return [s for s in list_signals(access_token) if s.enabled and s.pending_notification]


def get_signal(access_token: str, signal_id: str) -> Optional[TradingSignal]:
    uk = _user_key(access_token)
    return _user_signals.get(uk, {}).get(signal_id)


def toggle_signal(access_token: str, signal_id: str, enabled: bool) -> Optional[TradingSignal]:
    s = get_signal(access_token, signal_id)
    if s:
        s.enabled = enabled
        if enabled:
            s.pending_notification = False
    return s


def patch_signal(
    access_token: str,
    signal_id: str,
    *,
    enabled: Optional[bool] = None,
    trigger_price: Optional[float] = None,
) -> Optional[TradingSignal]:
    """Update enabled state and/or trigger price (clears pending when trigger moves)."""
    s = get_signal(access_token, signal_id)
    if not s:
        return None
    if enabled is not None:
        s.enabled = enabled
        if enabled:
            s.pending_notification = False
    if trigger_price is not None:
        if trigger_price <= 0:
            return s
        s.trigger_price = float(trigger_price)
        s.pending_notification = False
    return s


def delete_signal(access_token: str, signal_id: str) -> bool:
    uk = _user_key(access_token)
    if uk in _user_signals and signal_id in _user_signals[uk]:
        del _user_signals[uk][signal_id]
        return True
    return False


def dismiss_trigger(access_token: str, signal_id: str) -> Optional[TradingSignal]:
    """Clear pending notification."""
    s = get_signal(access_token, signal_id)
    if s:
        s.pending_notification = False
    return s


def _place_order_for_signal(broker: "BrokerClient", sig: TradingSignal) -> Optional[str]:
    from app.services.instrument_service import get_instrument_info

    trade_sym = sig.trade_symbol or sig.symbol
    info = get_instrument_info(broker, trade_sym)
    if not info:
        return None
    order_params: Dict[str, Any] = {
        "variety": broker.VARIETY_REGULAR,
        "exchange": info.get("exchange", "NSE"),
        "tradingsymbol": info.get("tradingsymbol", trade_sym),
        "transaction_type": sig.action.value,
        "quantity": sig.quantity,
        "product": sig.product,
        "order_type": sig.order_type,
        "validity": broker.VALIDITY_DAY,
    }
    if sig.order_type == "LIMIT" and sig.limit_price is not None:
        order_params["price"] = sig.limit_price
    try:
        return str(broker.place_order(**order_params))
    except Exception:
        return None


def execute_pending_trade(access_token: str, signal_id: str, broker: "BrokerClient") -> Optional[dict]:
    """Place order for a leg signal that was triggered with manual execution."""
    s = get_signal(access_token, signal_id)
    if not s or not s.enabled:
        return None
    if s.signal_mode != "leg":
        return None
    if s.execution_mode != "manual" or not s.pending_notification:
        return None
    oid = _place_order_for_signal(broker, s)
    if not oid:
        return None
    s.pending_notification = False
    s.enabled = False
    return {"signal_id": s.id, "order_id": oid}


def _symbol_matches(sig_symbol: str, price_key: str) -> bool:
    if not sig_symbol or not price_key:
        return False
    a = _normalize_symbol(sig_symbol.strip()).upper().replace(" ", "")
    b = _normalize_symbol(str(price_key).strip()).upper().replace(" ", "")
    return a == b


def check_and_execute(access_token: str, broker: "BrokerClient", price_key: str, last_price: float) -> List[dict]:
    """
    Check signals for this price update. Returns websocket events:
    - { type: "signal_triggered", signal_id, signal_mode, execution_mode, message }
    - { type: "signal_executed", signal_id, order_id }
    """
    uk = _user_key(access_token)
    events: List[dict] = []
    if last_price is None:
        return events

    for sig in list(_user_signals.get(uk, {}).values()):
        if not sig.enabled:
            continue
        if not _symbol_matches(sig.symbol, price_key):
            continue
        should_trigger = False
        if sig.condition == SignalCondition.ABOVE and last_price >= sig.trigger_price:
            should_trigger = True
        elif sig.condition == SignalCondition.BELOW and last_price <= sig.trigger_price:
            should_trigger = True
        if not should_trigger:
            continue
        if sig.pending_notification:
            continue

        if sig.signal_mode == "simple":
            sig.pending_notification = True
            events.append({
                "type": "signal_triggered",
                "signal_id": sig.id,
                "signal_mode": "simple",
                "execution_mode": "manual",
                "message": f"Condition met on {sig.symbol} @ ₹{last_price}",
            })
            continue

        if sig.execution_mode == "manual":
            sig.pending_notification = True
            events.append({
                "type": "signal_triggered",
                "signal_id": sig.id,
                "signal_mode": "leg",
                "execution_mode": "manual",
                "message": f"Ready to execute {sig.action.value} {sig.quantity} on {(sig.trade_symbol or sig.symbol)}",
            })
            continue

        oid = _place_order_for_signal(broker, sig)
        if oid:
            sig.enabled = False
            sig.pending_notification = False
            events.append({"type": "signal_executed", "signal_id": sig.id, "order_id": oid})
    return events
