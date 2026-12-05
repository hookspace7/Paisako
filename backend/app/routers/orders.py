"""Order management endpoints."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from typing import Optional

from app.auth.dependencies import get_access_token, get_broker
from app.broker import BrokerClient
from app.services.instrument_service import get_instrument_info
from app.services.order_flow import place_order_with_risk

router = APIRouter()

VALID_PRODUCTS = ("MIS", "CNC", "NRML")
VALID_ORDER_TYPES = ("MARKET", "LIMIT", "SL", "SL-M")
VALID_TRANSACTION_TYPES = ("BUY", "SELL")


class PlaceOrderRequest(BaseModel):
    symbol: str
    transaction_type: str  # BUY or SELL
    quantity: int
    product: str = "MIS"  # MIS, CNC, NRML
    order_type: str = "MARKET"  # MARKET, LIMIT, SL, SL-M
    price: Optional[float] = None
    trigger_price: Optional[float] = None
    validity: str = "DAY"
    disclosed_quantity: Optional[int] = None
    tag: Optional[str] = None


class ModifyOrderRequest(BaseModel):
    quantity: Optional[int] = None
    price: Optional[float] = None
    trigger_price: Optional[float] = None
    order_type: Optional[str] = None
    validity: Optional[str] = None


class ClosePositionRequest(BaseModel):
    symbol: str
    transaction_type: str
    quantity: float = Field(gt=0, allow_inf_nan=False)
    product: str = "NRML"
    order_type: str = "MARKET"
    price: Optional[float] = None
    trigger_price: Optional[float] = None


@router.get("/")
async def list_orders(broker: BrokerClient = Depends(get_broker)):
    """List all orders for the day."""
    try:
        orders = broker.orders()
        return {"orders": orders}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/trades/all")
async def list_trades(broker: BrokerClient = Depends(get_broker)):
    """List all executed trades for the day."""
    try:
        trades = broker.trades()
        return {"trades": trades}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/{order_id}")
async def get_order(order_id: str, broker: BrokerClient = Depends(get_broker)):
    """Get order history for a specific order."""
    try:
        history = broker.order_history(order_id)
        return {"order_id": order_id, "history": history}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/")
async def place_order(
    body: PlaceOrderRequest,
    broker: BrokerClient = Depends(get_broker),
    access_token: str = Depends(get_access_token),
):
    """Place a new order (risk engine applied: daily limits, kill switch)."""
    if body.transaction_type not in VALID_TRANSACTION_TYPES:
        raise HTTPException(status_code=400, detail=f"transaction_type must be one of {VALID_TRANSACTION_TYPES}")
    if body.product not in VALID_PRODUCTS:
        raise HTTPException(status_code=400, detail=f"product must be one of {VALID_PRODUCTS}")
    if body.order_type not in VALID_ORDER_TYPES:
        raise HTTPException(status_code=400, detail=f"order_type must be one of {VALID_ORDER_TYPES}")
    if body.quantity < 1:
        raise HTTPException(status_code=400, detail="quantity must be positive")
    if body.order_type in ("LIMIT", "SL") and body.price is None:
        raise HTTPException(status_code=400, detail="price required for LIMIT and SL orders")
    if body.order_type in ("SL", "SL-M") and body.trigger_price is None:
        raise HTTPException(status_code=400, detail="trigger_price required for SL and SL-M orders")
    info = get_instrument_info(broker, body.symbol)
    if not info:
        raise HTTPException(status_code=404, detail="Symbol not found")
    validity = body.validity or broker.VALIDITY_DAY
    try:
        order_id, meta = place_order_with_risk(
            broker,
            access_token,
            symbol=body.symbol,
            transaction_type=body.transaction_type,
            quantity=body.quantity,
            product=body.product,
            order_type=body.order_type,
            price=body.price,
            trigger_price=body.trigger_price,
            validity=validity,
            disclosed_quantity=body.disclosed_quantity,
            tag=body.tag,
        )
        return {"order_id": order_id, "status": "placed", "meta": meta}
    except ValueError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


def _delta_symbol(symbol: str) -> str:
    raw = symbol.split(":")[-1].upper()
    return "XAUTUSD" if raw in {"GOLD", "XAUUSD", "XAU"} else raw


@router.post("/close")
async def close_position(
    body: ClosePositionRequest,
    broker: BrokerClient = Depends(get_broker),
    access_token: str = Depends(get_access_token),
):
    """Flatten a live position with a market (or stop) order."""
    if body.transaction_type not in VALID_TRANSACTION_TYPES:
        raise HTTPException(status_code=400, detail=f"transaction_type must be one of {VALID_TRANSACTION_TYPES}")
    if body.quantity <= 0:
        raise HTTPException(status_code=400, detail="quantity must be positive")
    symbol = _delta_symbol(body.symbol)
    try:
        if getattr(broker, "broker_name", "") == "delta":
            if not body.quantity.is_integer():
                raise ValueError("Delta closes require a whole number of contracts.")
            qty = int(body.quantity)
            raw = broker.positions()
            positions = raw.get("net", []) if isinstance(raw, dict) else raw
            position = next((row for row in positions if row.get("tradingsymbol") == symbol), None)
            size = float(position.get("quantity") or 0) if position else 0
            if not size or qty > abs(size) or body.transaction_type != ("SELL" if size > 0 else "BUY"):
                raise ValueError("The position changed. Refresh positions and review the close again.")
            order_id = broker.place_order(
                variety=broker.VARIETY_REGULAR,
                exchange="DELTA",
                tradingsymbol=symbol,
                transaction_type=body.transaction_type,
                quantity=qty,
                product=body.product or "NRML",
                order_type=body.order_type or "MARKET",
                price=body.price,
                trigger_price=body.trigger_price,
                validity=broker.VALIDITY_IOC if (body.order_type or "MARKET") == "MARKET" else broker.VALIDITY_DAY,
                reduce_only=True,
            )
            return {"order_id": order_id, "status": "placed", "meta": {"symbol": symbol}}
        qty = max(1, int(round(body.quantity)))
        order_id, meta = place_order_with_risk(
            broker,
            access_token,
            symbol=body.symbol,
            transaction_type=body.transaction_type,
            quantity=qty,
            product=body.product,
            order_type=body.order_type,
            price=body.price,
            trigger_price=body.trigger_price,
        )
        return {"order_id": order_id, "status": "placed", "meta": meta}
    except ValueError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.put("/{order_id}")
async def modify_order(
    order_id: str,
    body: ModifyOrderRequest,
    broker: BrokerClient = Depends(get_broker),
):
    """Modify an open or pending order."""
    params = {k: v for k, v in body.model_dump().items() if v is not None}
    if not params:
        raise HTTPException(status_code=400, detail="No modification parameters provided")
    try:
        result = broker.modify_order(
            order_id,
            variety=broker.VARIETY_REGULAR,
            **params,
        )
        return {"order_id": result, "status": "modified"}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{order_id}")
async def cancel_order(order_id: str, broker: BrokerClient = Depends(get_broker)):
    """Cancel an open or pending order."""
    try:
        result = broker.cancel_order(
            order_id,
            variety=broker.VARIETY_REGULAR,
        )
        return {"order_id": result, "status": "cancelled"}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
