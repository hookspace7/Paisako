"""KiteConnect adapter — implements :class:`BrokerClient` on top of the
``kiteconnect`` SDK.

This is the *only* file that should import ``kiteconnect``.  The rest of
the application interacts exclusively through the abstract
:class:`BrokerClient` interface.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional, Union

from kiteconnect import KiteConnect

from app.broker.base import BrokerClient
from app.config import settings


class KiteBrokerClient(BrokerClient):
    """Thin wrapper that delegates to :class:`kiteconnect.KiteConnect`."""

    def __init__(self, access_token: str) -> None:
        self._kite = KiteConnect(api_key=settings.KITE_API_KEY)
        self._kite.set_access_token(access_token)

    @property
    def broker_name(self) -> str:
        return "kite"

    # -- helpers -----------------------------------------------------------

    @staticmethod
    def _as_list(instruments: Union[str, List[str]]) -> list:
        if isinstance(instruments, str):
            return [instruments]
        return list(instruments)

    # -- Execution ---------------------------------------------------------

    def place_order(
        self,
        *,
        variety: str = "regular",
        exchange: str,
        tradingsymbol: str,
        transaction_type: str,
        quantity: int,
        product: str,
        order_type: str,
        price: Optional[float] = None,
        trigger_price: Optional[float] = None,
        validity: str = "DAY",
        disclosed_quantity: Optional[int] = None,
        tag: Optional[str] = None,
    ) -> str:
        kwargs: Dict[str, Any] = {
            "variety": variety,
            "exchange": exchange,
            "tradingsymbol": tradingsymbol,
            "transaction_type": transaction_type,
            "quantity": quantity,
            "product": product,
            "order_type": order_type,
            "price": price,
            "trigger_price": trigger_price,
            "validity": validity,
            "tag": tag,
        }
        if disclosed_quantity is not None:
            kwargs["disclosed_quantity"] = disclosed_quantity
        return str(self._kite.place_order(**kwargs))

    def modify_order(
        self,
        order_id: str,
        *,
        variety: str = "regular",
        quantity: Optional[int] = None,
        price: Optional[float] = None,
        trigger_price: Optional[float] = None,
        order_type: Optional[str] = None,
        validity: Optional[str] = None,
    ) -> str:
        kwargs: Dict[str, Any] = {"variety": variety, "order_id": order_id}
        if quantity is not None:
            kwargs["quantity"] = quantity
        if price is not None:
            kwargs["price"] = price
        if trigger_price is not None:
            kwargs["trigger_price"] = trigger_price
        if order_type is not None:
            kwargs["order_type"] = order_type
        if validity is not None:
            kwargs["validity"] = validity
        return str(self._kite.modify_order(**kwargs))

    def cancel_order(self, order_id: str, *, variety: str = "regular") -> str:
        return str(self._kite.cancel_order(variety=variety, order_id=order_id))

    def orders(self) -> List[Dict[str, Any]]:
        return self._kite.orders()

    def order_history(self, order_id: str) -> List[Dict[str, Any]]:
        return self._kite.order_history(order_id)

    def trades(self) -> List[Dict[str, Any]]:
        return self._kite.trades()

    # -- Account -----------------------------------------------------------

    def profile(self) -> Dict[str, Any]:
        return self._kite.profile()

    def margins(self, segment: Optional[str] = None) -> Any:
        return self._kite.margins(segment)

    def holdings(self) -> List[Dict[str, Any]]:
        return self._kite.holdings()

    def positions(self) -> Dict[str, Any]:
        return self._kite.positions()

    # -- Market data -------------------------------------------------------

    def quote(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        return self._kite.quote(self._as_list(instruments))

    def ohlc(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        return self._kite.ohlc(self._as_list(instruments))

    def ltp(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        return self._kite.ltp(self._as_list(instruments))

    def historical_data(
        self,
        instrument_token: int,
        from_date: datetime,
        to_date: datetime,
        interval: str,
    ) -> List[Dict[str, Any]]:
        return self._kite.historical_data(instrument_token, from_date, to_date, interval)

    def instruments(self, exchange: Optional[str] = None) -> List[Dict[str, Any]]:
        if exchange:
            return self._kite.instruments(exchange)
        return self._kite.instruments()
