"""Delta Exchange adapter for the shared BrokerClient interface."""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Dict, List, Optional, Union
from urllib.parse import urlencode

import requests

from app.broker.base import BrokerClient


class DeltaBrokerClient(BrokerClient):
    """REST adapter for Delta Exchange India API."""

    VALIDITY_DAY = "gtc"
    VALIDITY_IOC = "ioc"

    def __init__(self, api_key: str, api_secret: str, base_url: str = "https://api.india.delta.exchange") -> None:
        self.api_key = api_key
        self.api_secret = api_secret
        self.base_url = base_url.rstrip("/")
        self._products_by_id: Dict[int, Dict[str, Any]] = {}

    @property
    def broker_name(self) -> str:
        return "delta"

    def _signature(self, method: str, timestamp: str, path: str, query_string: str, payload: str) -> str:
        message = f"{method}{timestamp}{path}{query_string}{payload}"
        return hmac.new(
            self.api_secret.encode("utf-8"),
            message.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        body: Optional[Dict[str, Any]] = None,
        auth: bool = True,
    ) -> Any:
        data = self._request_envelope(method, path, params=params, body=body, auth=auth)
        return data.get("result", data)

    def _request_envelope(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        body: Optional[Dict[str, Any]] = None,
        auth: bool = True,
    ) -> Dict[str, Any]:
        method = method.upper()
        clean_params = {k: v for k, v in (params or {}).items() if v not in (None, "")}
        query_string = f"?{urlencode(clean_params)}" if clean_params else ""
        payload = json.dumps(body, separators=(",", ":")) if body is not None else ""
        last_error: Optional[Exception] = None
        # A timed-out write may already have reached the exchange. Never replay it.
        for attempt in range(3 if method == "GET" else 1):
            headers = {
                "Accept": "application/json",
                "Content-Type": "application/json",
                "User-Agent": "tradehook-python-rest-client",
            }
            if auth:
                timestamp = str(int(time.time()))
                headers.update(
                    {
                        "api-key": self.api_key,
                        "timestamp": timestamp,
                        "signature": self._signature(method, timestamp, path, query_string, payload),
                    }
                )
            try:
                response = requests.request(
                    method,
                    f"{self.base_url}{path}",
                    params=clean_params,
                    data=payload if payload else None,
                    headers=headers,
                    timeout=(3, 10),
                )
            except requests.RequestException as exc:
                last_error = RuntimeError("Delta is unreachable. Check the API environment URL and try again.")
                time.sleep(0.2 * (attempt + 1))
                continue
            try:
                data = response.json()
            except ValueError:
                last_error = RuntimeError(f"Delta returned a non-JSON response ({response.status_code}).")
                time.sleep(0.2 * (attempt + 1))
                continue
            detail = data.get("error") or data.get("message") or data
            expired = "expired_signature" in str(detail).lower() or "invalid_expiry" in str(detail).lower()
            if expired or response.status_code in {429, 500, 502, 503, 504}:
                last_error = RuntimeError(self._safe_error(detail))
                time.sleep(0.25 * (attempt + 1))
                continue
            if response.status_code >= 400 or data.get("success") is False:
                raise RuntimeError(self._safe_error(detail))
            return data
        raise last_error or RuntimeError("Delta request failed after retries.")

    @staticmethod
    def _safe_error(detail: Any) -> str:
        if isinstance(detail, dict):
            code = str(detail.get("code") or "")
            context = detail.get("context") if isinstance(detail.get("context"), dict) else {}
            client_ip = str(context.get("client_ip") or context.get("ip") or "")
            if code == "ip_not_whitelisted_for_api_key":
                ip = client_ip or "this computer"
                return (
                    f"Delta blocked this API key because {ip} is not on the key's IP whitelist. "
                    "In Delta India: Settings → API keys → edit this key → add that IPv6 address "
                    "(or turn off IP restriction), then wait a minute and refresh."
                )
        text = str(detail)
        if len(text) > 280:
            text = text[:277] + "..."
        return text.replace("api_secret", "").replace("api-secret", "")

    def verify(self) -> Dict[str, Any]:
        """Prove the key works with a required authenticated read."""
        wallets = self._request("GET", "/v2/wallet/balances")
        if wallets is None:
            raise RuntimeError("Delta did not return wallet balances for this API key.")
        prefs: Dict[str, Any] = {}
        try:
            prefs = self._request("GET", "/v2/users/trading_preferences") or {}
        except Exception:
            prefs = {}
        return {"wallets": wallets if isinstance(wallets, list) else [], "preferences": prefs}

    def _paginated_get(
        self,
        path: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        page_size: int = 50,
        max_pages: int = 5,
    ) -> List[Dict[str, Any]]:
        """Fetch cursor-paginated Delta endpoints.

        Delta currently documents cursor pagination for fills, order history,
        products, orders, and wallet transactions. Page sizes above 50 may be
        capped or rejected, so keep this conservative.
        """
        out: List[Dict[str, Any]] = []
        after: Optional[str] = None
        for _ in range(max_pages):
            envelope = self._request_envelope(
                "GET",
                path,
                params={**(params or {}), "page_size": min(page_size, 50), "after": after},
            )
            result = envelope.get("result") or []
            if isinstance(result, list):
                out.extend(result)
            meta = envelope.get("meta") or {}
            next_after = meta.get("after")
            if not next_after or next_after == after:
                break
            after = str(next_after)
        return out

    @staticmethod
    def _to_float(value: Any, default: float = 0.0) -> float:
        try:
            return float(value)
        except (TypeError, ValueError):
            return default

    @staticmethod
    def _symbol(symbol: str) -> str:
        raw = symbol.split(":", 1)[-1].upper()
        aliases = {
            "GOLD": "XAUTUSD",
            "XAU": "XAUTUSD",
            "XAUUSD": "XAUTUSD",
        }
        return aliases.get(raw, raw)

    @staticmethod
    def _order_type(order_type: Optional[str]) -> str:
        mapping = {
            "MARKET": "market_order",
            "LIMIT": "limit_order",
            "SL": "limit_order",
            "SL-M": "market_order",
        }
        return mapping.get((order_type or "MARKET").upper(), order_type or "market_order")

    @staticmethod
    def _side(transaction_type: str) -> str:
        return transaction_type.lower()

    @staticmethod
    def _normalize_order(order: Dict[str, Any]) -> Dict[str, Any]:
        size = int(DeltaBrokerClient._to_float(order.get("size")))
        unfilled = int(DeltaBrokerClient._to_float(order.get("unfilled_size")))
        filled = max(size - unfilled, 0)
        return {
            **order,
            "order_id": str(order.get("id") or order.get("order_id") or ""),
            "status": str(order.get("state") or "").upper(),
            "tradingsymbol": order.get("product_symbol") or order.get("product", {}).get("symbol") or "",
            "exchange": "DELTA",
            "transaction_type": str(order.get("side") or "").upper(),
            "quantity": size,
            "average_price": DeltaBrokerClient._to_float(order.get("average_fill_price")),
            "filled_quantity": filled,
            "pending_quantity": unfilled,
            "order_type": str(order.get("order_type") or "").upper(),
            "product": "NRML",
        }

    @staticmethod
    def _normalize_fill(fill: Dict[str, Any]) -> Dict[str, Any]:
        return {
            **fill,
            "trade_id": str(fill.get("id") or ""),
            "order_id": str(fill.get("order_id") or ""),
            "tradingsymbol": fill.get("product_symbol") or (fill.get("product") or {}).get("symbol") or "",
            "exchange": "DELTA",
            "transaction_type": str(fill.get("side") or "").upper(),
            "quantity": DeltaBrokerClient._to_float(fill.get("size")),
            "average_price": DeltaBrokerClient._to_float(fill.get("price")),
            "filled_quantity": DeltaBrokerClient._to_float(fill.get("size")),
            "pending_quantity": 0,
            "status": "COMPLETE",
            "product": "NRML",
            "order_type": str((fill.get("meta_data") or {}).get("order_type") or "").upper(),
            "currency": fill.get("settling_asset_symbol") or (fill.get("product") or {}).get("settling_asset", {}).get("symbol") or "USD",
        }

    def product_metadata(self, symbol: str) -> Dict[str, Any]:
        """Read full, uncached contract metadata without authentication."""
        return self._request("GET", f"/v2/products/{self._symbol(symbol)}", auth=False)

    def _product_id(self, symbol: str) -> int:
        symbol = self._symbol(symbol)
        if symbol.isdigit():
            return int(symbol)
        product = self._request("GET", f"/v2/products/{symbol}", auth=False)
        self._products_by_id[int(product["id"])] = product
        return int(product["id"])

    def _product_symbol(self, product_id: int) -> str:
        product = self._products_by_id.get(int(product_id))
        if product:
            return str(product.get("symbol") or product_id)
        for product in self.instruments():
            try:
                if int(product.get("instrument_token")) == int(product_id):
                    return str(product.get("tradingsymbol") or product_id)
            except (TypeError, ValueError):
                continue
        return str(product_id)

    def place_order(
        self,
        *,
        variety: str = "regular",
        exchange: str,
        tradingsymbol: str,
        transaction_type: str,
        quantity: Union[int, float],
        product: str,
        order_type: str,
        price: Optional[float] = None,
        trigger_price: Optional[float] = None,
        validity: str = "DAY",
        disclosed_quantity: Optional[int] = None,
        tag: Optional[str] = None,
        reduce_only: bool = False,
    ) -> str:
        if not isinstance(quantity, (int, float)) or isinstance(quantity, bool) or not float(quantity).is_integer() or quantity <= 0:
            raise ValueError("Delta order size must be a positive whole number of contracts.")
        product_id = self._product_id(tradingsymbol)
        if price is not None or trigger_price is not None:
            product_info = self._products_by_id.get(product_id) or self.product_metadata(str(product_id))
            try:
                tick = Decimal(str(product_info.get("tick_size")))
                if not tick.is_finite() or tick <= 0:
                    raise ValueError("Delta did not return a valid price increment.")
                for value in (price, trigger_price):
                    if value is None:
                        continue
                    amount = Decimal(str(value))
                    if not amount.is_finite() or amount <= 0 or amount % tick:
                        raise ValueError(f"Delta prices must be positive multiples of {tick:f}.")
            except InvalidOperation as exc:
                raise ValueError("Delta price or price increment is invalid.") from exc
        payload: Dict[str, Any] = {
            "product_id": product_id,
            "size": int(quantity),
            "side": self._side(transaction_type),
            "order_type": self._order_type(order_type),
            "time_in_force": "ioc" if validity == self.VALIDITY_IOC else "gtc",
        }
        if price is not None:
            payload["limit_price"] = str(price)
        if trigger_price is not None:
            payload["stop_price"] = str(trigger_price)
            payload["stop_order_type"] = "stop_loss_order"
        if tag:
            payload["client_order_id"] = tag[:32]
        if reduce_only:
            payload["reduce_only"] = True
        order = self._request("POST", "/v2/orders", body=payload)
        return str(order.get("id") or order.get("order_id") or "")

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
        current = self._request("GET", f"/v2/orders/{order_id}")
        payload: Dict[str, Any] = {"id": int(order_id), "product_id": current.get("product_id")}
        if quantity is not None:
            payload["size"] = quantity
        if price is not None:
            payload["limit_price"] = str(price)
        if trigger_price is not None:
            payload["stop_price"] = str(trigger_price)
        if order_type is not None:
            payload["order_type"] = self._order_type(order_type)
        if validity is not None:
            payload["time_in_force"] = "ioc" if validity == self.VALIDITY_IOC else "gtc"
        self._request("PUT", "/v2/orders", body=payload)
        return order_id

    def cancel_order(self, order_id: str, *, variety: str = "regular") -> str:
        current = self._request("GET", f"/v2/orders/{order_id}")
        self._request("DELETE", "/v2/orders", body={"id": int(order_id), "product_id": current.get("product_id")})
        return order_id

    def orders(self) -> List[Dict[str, Any]]:
        result = self._paginated_get("/v2/orders", page_size=50, max_pages=1)
        return [self._normalize_order(o) for o in (result or [])]

    def order_history(self, order_id: str) -> List[Dict[str, Any]]:
        order = self._request("GET", f"/v2/orders/{order_id}")
        return [self._normalize_order(order)]

    def order_by_client_id(self, client_order_id: str) -> Dict[str, Any]:
        """Resolve an uncertain write without submitting a second order."""
        from urllib.parse import quote
        order = self._request("GET", f"/v2/orders/client_order_id/{quote(client_order_id, safe='')}")
        return self._normalize_order(order)

    def trades(self) -> List[Dict[str, Any]]:
        try:
            result = self._paginated_get("/v2/fills", page_size=50, max_pages=2)
        except Exception:
            envelope = self._request_envelope("GET", "/v2/fills", params={"page_size": 50})
            result = envelope.get("result") or []
        return [self._normalize_fill(f) for f in (result or [])]

    def orders_history(self) -> List[Dict[str, Any]]:
        result = self._paginated_get("/v2/orders/history")
        return [self._normalize_order(o) for o in (result or [])]

    def wallet_transactions(self) -> List[Dict[str, Any]]:
        # Performance is aggregated from broker wallet cashflows. Fetch a
        # deeper bounded window so daily P&L is not truncated at 250 rows.
        return self._paginated_get("/v2/wallet/transactions", max_pages=20)

    def profile(self) -> Dict[str, Any]:
        prefs: Dict[str, Any] = {}
        try:
            prefs = self._request("GET", "/v2/users/trading_preferences") or {}
        except Exception:
            prefs = {}
        if not isinstance(prefs, dict):
            prefs = {}
        user_id = str(prefs.get("user_id") or prefs.get("id") or "")
        vip = prefs.get("vip_level")
        return {
            "user_id": user_id or "delta-account",
            "user_name": f"Delta {user_id}" if user_id else "Delta account",
            "user_shortname": "Delta",
            "email": "",
            "broker": "delta",
            "exchanges": ["DELTA"],
            "products": ["NRML"],
            "order_types": ["MARKET", "LIMIT"],
            "country": "",
            "kyc_status": f"VIP {vip}" if vip is not None else "",
            "vip_level": vip,
            "volume_30d": prefs.get("volume_30d"),
        }

    def margins(self, segment: Optional[str] = None) -> Any:
        wallets = self._request("GET", "/v2/wallet/balances") or []
        if not isinstance(wallets, list):
            wallets = []
        available = sum(self._to_float(w.get("available_balance")) for w in wallets if isinstance(w, dict))
        net = sum(self._to_float(w.get("balance")) for w in wallets if isinstance(w, dict))
        return {
            "delta": {
                "enabled": True,
                "net": net,
                "available": {"cash": available, "live_balance": available},
                "currency": next(
                    (
                        str(w.get("asset_symbol") or w.get("symbol"))
                        for w in wallets
                        if isinstance(w, dict)
                        and (w.get("asset_symbol") or w.get("symbol"))
                        and DeltaBrokerClient._to_float(w.get("available_balance") or w.get("balance")) > 0
                    ),
                    "USD",
                ),
                "wallets": wallets,
            }
        }

    def holdings(self) -> List[Dict[str, Any]]:
        return []

    def positions(self) -> Dict[str, Any]:
        positions: List[Dict[str, Any]] = []
        errors: List[str] = []
        for path in ("/v2/positions/margined", "/v2/positions"):
            try:
                raw = self._request("GET", path)
            except Exception as exc:
                errors.append(str(exc))
                continue
            if isinstance(raw, list):
                positions = raw
                break
            if isinstance(raw, dict):
                nested = raw.get("positions") or raw.get("result") or []
                if isinstance(nested, list):
                    positions = nested
                    break
        if not positions and errors:
            raise RuntimeError(errors[0])
        normalized = [
            {
                **p,
                "tradingsymbol": p.get("product_symbol") or p.get("product", {}).get("symbol") or "",
                "exchange": "DELTA",
                "quantity": self._to_float(p.get("size") or p.get("quantity")),
                "average_price": self._to_float(p.get("entry_price")),
                "last_price": self._to_float(p.get("mark_price") or p.get("spot_price")),
                "unrealized_pnl": self._to_float(p.get("unrealized_pnl")),
                "realized_pnl": self._to_float(p.get("realized_pnl")),
                "pnl": self._to_float(p.get("realized_pnl")) + self._to_float(p.get("unrealized_pnl")),
                "product": "NRML",
            }
            for p in (positions or [])
            if isinstance(p, dict)
        ]
        return {"net": normalized, "day": normalized}

    def quote(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        symbols = [instruments] if isinstance(instruments, str) else list(instruments)
        quotes: Dict[str, Any] = {}
        for raw_symbol in symbols:
            symbol = self._symbol(raw_symbol)
            try:
                ticker = self._request("GET", f"/v2/tickers/{symbol}", auth=False)
            except Exception:
                continue
            quotes[raw_symbol] = {
                "instrument_token": ticker.get("product_id"),
                "last_price": self._to_float(ticker.get("close") or ticker.get("mark_price") or ticker.get("spot_price")),
                "currency": ticker.get("turnover_symbol") or ticker.get("settling_asset_symbol") or "USD",
                "ohlc": {
                    "open": self._to_float(ticker.get("open")),
                    "high": self._to_float(ticker.get("high")),
                    "low": self._to_float(ticker.get("low")),
                    "close": self._to_float(ticker.get("close")),
                },
                "volume": self._to_float(ticker.get("volume")),
                "raw": ticker,
            }
        return quotes

    def ohlc(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        return self.quote(instruments)

    def ltp(self, instruments: Union[str, List[str]]) -> Dict[str, Any]:
        quotes = self.quote(instruments)
        return {k: {"instrument_token": v.get("instrument_token"), "last_price": v.get("last_price")} for k, v in quotes.items()}

    def historical_data(
        self,
        instrument_token: int,
        from_date: datetime,
        to_date: datetime,
        interval: str,
    ) -> List[Dict[str, Any]]:
        resolution = {
            "minute": "1m",
            "3minute": "3m",
            "5minute": "5m",
            "15minute": "15m",
            "30minute": "30m",
            "60minute": "1h",
            "day": "1d",
        }.get(interval, interval)
        result = self._request(
            "GET",
            "/v2/history/candles",
            params={
                "resolution": resolution,
                "symbol": self._product_symbol(instrument_token),
                "start": int(from_date.timestamp()),
                "end": int(to_date.timestamp()),
            },
            auth=False,
        )
        candles = []
        for candle in result or []:
            ts = candle.get("time")
            date = datetime.fromtimestamp(int(ts), timezone.utc).isoformat() if ts is not None else ""
            candles.append({
                "date": date,
                "open": self._to_float(candle.get("open")),
                "high": self._to_float(candle.get("high")),
                "low": self._to_float(candle.get("low")),
                "close": self._to_float(candle.get("close")),
                "volume": self._to_float(candle.get("volume")),
            })
        return sorted(candles, key=lambda c: c["date"])

    def instruments(self, exchange: Optional[str] = None) -> List[Dict[str, Any]]:
        result = self._request("GET", "/v2/products", params={"page_size": 500}, auth=False)
        instruments = [
            {
                **p,
                "instrument_token": p.get("id"),
                "tradingsymbol": p.get("symbol"),
                "exchange": "DELTA",
                "name": p.get("description") or p.get("symbol"),
            }
            for p in (result or [])
        ]
        for p in instruments:
            try:
                self._products_by_id[int(p["instrument_token"])] = p
            except (KeyError, TypeError, ValueError):
                pass
        return instruments
