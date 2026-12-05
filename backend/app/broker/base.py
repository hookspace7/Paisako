"""Abstract broker client — the single interface that the rest of the app
programmes against.

Every concrete broker (Kite, Dhan, Upstox …) implements this ABC.
All methods intentionally return plain dicts/lists so existing consumers
continue to work without a full data-model migration.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from typing import Any, Dict, List, Optional, Union


class BrokerClient(ABC):
    """Unified execution / account / market-data interface."""

    # ------------------------------------------------------------------
    # Standard constants — adapters may override if the broker uses
    # different string tokens, but the *semantics* stay the same.
    # ------------------------------------------------------------------
    VARIETY_REGULAR: str = "regular"
    VARIETY_AMO: str = "amo"
    VALIDITY_DAY: str = "DAY"
    VALIDITY_IOC: str = "IOC"

    # ------------------------------------------------------------------
    # Identity
    # ------------------------------------------------------------------
    @property
    @abstractmethod
    def broker_name(self) -> str:
        """Human-readable broker identifier, e.g. ``'kite'``."""
        ...

    # ------------------------------------------------------------------
    # Execution
    # ------------------------------------------------------------------
    @abstractmethod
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
        """Place an order. Returns the broker order-id as a string."""
        ...

    @abstractmethod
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
        """Modify a pending order. Returns the order-id."""
        ...

    @abstractmethod
    def cancel_order(self, order_id: str, *, variety: str = "regular") -> str:
        """Cancel a pending order. Returns the order-id."""
        ...

    @abstractmethod
    def orders(self) -> List[Dict[str, Any]]:
        """List all orders for the day."""
        ...

    @abstractmethod
    def order_history(self, order_id: str) -> List[Dict[str, Any]]:
        """Status trail for a single order."""
        ...

    @abstractmethod
    def trades(self) -> List[Dict[str, Any]]:
        """Executed trades for the day."""
        ...

    # ------------------------------------------------------------------
    # Account
    # ------------------------------------------------------------------
    @abstractmethod
    def profile(self) -> Dict[str, Any]:
        """Authenticated user profile."""
        ...

    @abstractmethod
    def margins(self, segment: Optional[str] = None) -> Any:
        """Available margins / funds."""
        ...

    @abstractmethod
    def holdings(self) -> List[Dict[str, Any]]:
        """Equity holdings (delivery positions)."""
        ...

    @abstractmethod
    def positions(self) -> Dict[str, Any]:
        """Open positions — typically ``{"net": [...], "day": [...]}``."""
        ...

    # ------------------------------------------------------------------
    # Market data
    # ------------------------------------------------------------------
    @abstractmethod
    def quote(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        """Full quote (LTP, OHLC, depth, OI …) for one or more instruments.

        ``instruments`` uses ``"EXCHANGE:SYMBOL"`` notation.
        """
        ...

    @abstractmethod
    def ohlc(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        """OHLC snapshot for instruments."""
        ...

    @abstractmethod
    def ltp(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        """Last traded price for instruments."""
        ...

    @abstractmethod
    def historical_data(
        self,
        instrument_token: int,
        from_date: datetime,
        to_date: datetime,
        interval: str,
    ) -> List[Dict[str, Any]]:
        """Historical OHLCV candles."""
        ...

    @abstractmethod
    def instruments(self, exchange: Optional[str] = None) -> List[Dict[str, Any]]:
        """Master instrument list, optionally filtered by exchange."""
        ...
