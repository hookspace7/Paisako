"""
Central order placement with risk checks (used by REST and strategy auto-exec).
"""
from __future__ import annotations

from typing import Any, Optional, Tuple

from app.broker import BrokerClient
from app.services.instrument_service import get_instrument_info
from app.services.risk_engine import check_order_allowed, record_trade_opened


def place_order_with_risk(
    broker: BrokerClient,
    access_token: str,
    *,
    symbol: str,
    transaction_type: str,
    quantity: int,
    product: str = "MIS",
    order_type: str = "MARKET",
    price: Optional[float] = None,
    trigger_price: Optional[float] = None,
    validity: str = "DAY",
    disclosed_quantity: Optional[int] = None,
    tag: Optional[str] = None,
    skip_risk: bool = False,
    reduce_only: bool = False,
) -> Tuple[str, dict]:
    """
    Returns (order_id, meta). Raises ValueError on risk block or missing instrument.
    """
    info = get_instrument_info(broker, symbol)
    if not info:
        raise ValueError("Symbol not found")

    est_price = float(price or 0)
    if est_price <= 0:
        try:
            q = broker.quote([f"{info.get('exchange')}:{info.get('tradingsymbol')}"])
            k = next(iter(q.keys()))
            est_price = float(q[k].get("last_price") or q[k].get("ohlc", {}).get("close") or 0)
        except Exception:
            est_price = 0.0

    allowed, reason = check_order_allowed(access_token, quantity, est_price, skip_kill_check=False)
    if not allowed and not skip_risk:
        raise ValueError(reason)

    exchange = info.get("exchange", "NSE")
    tradingsymbol = info.get("tradingsymbol", symbol)
    extra = {"reduce_only": True} if reduce_only else {}
    order_id = broker.place_order(
        variety=broker.VARIETY_REGULAR,
        exchange=exchange,
        tradingsymbol=tradingsymbol,
        transaction_type=transaction_type,
        quantity=quantity,
        product=product,
        order_type=order_type,
        price=price,
        trigger_price=trigger_price,
        validity=validity,
        disclosed_quantity=disclosed_quantity,
        tag=tag,
        **extra,
    )
    if not skip_risk:
        record_trade_opened(access_token)
    return str(order_id), {"exchange": exchange, "tradingsymbol": tradingsymbol}
