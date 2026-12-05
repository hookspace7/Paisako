"""Public Delta India market data (no API keys). Crypto and gold perpetuals."""
from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import requests

from app.services.trade_validation import INTERVAL_SECONDS

DELTA_PUBLIC_BASE = "https://api.india.delta.exchange"

FEATURED = [
    {"symbol": "BTCUSD", "label": "Bitcoin", "kind": "crypto"},
    {"symbol": "ETHUSD", "label": "Ethereum", "kind": "crypto"},
    {"symbol": "SOLUSD", "label": "Solana", "kind": "crypto"},
    {"symbol": "XAUTUSD", "label": "Gold", "kind": "gold"},
]

_GOLD_KEYS = ("XAUT", "PAXG", "GOLD", "XAU")
_CRYPTO_KEYS = ("BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "ADA", "AVAX", "LINK", "DOT")


def _get(path: str, params: dict[str, Any] | None = None) -> Any:
    response = requests.get(
        f"{DELTA_PUBLIC_BASE}{path}",
        params=params,
        headers={"Accept": "application/json", "User-Agent": "tradehook-python"},
        timeout=(3, 20),
    )
    response.raise_for_status()
    data = response.json()
    if data.get("success") is False:
        raise RuntimeError(str(data.get("error") or data.get("message") or data))
    return data.get("result", data)


def _kind(symbol: str) -> str | None:
    upper = symbol.upper()
    if any(key in upper for key in _GOLD_KEYS):
        return "gold"
    if any(key in upper for key in _CRYPTO_KEYS):
        return "crypto"
    return None


def _is_chart_product(product: dict[str, Any]) -> bool:
    symbol = str(product.get("symbol") or "")
    if not _kind(symbol):
        return False
    contract = str(product.get("contract_type") or product.get("product_type") or "").lower()
    if "option" in contract or symbol.endswith("C") and "P" in symbol[-4:]:
        return False
    if contract and contract not in {
        "perpetual_futures",
        "futures",
        "perpetual",
        "spot",
        "move_options",
        "",
    }:
        if "perpetual" not in contract and "future" not in contract and "spot" not in contract:
            return False
    state = str(product.get("state") or "live").lower()
    return state in {"live", "active", ""}


def list_chart_products() -> list[dict[str, Any]]:
    result = _get("/v2/products", params={"page_size": 500})
    products = result if isinstance(result, list) else []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for featured in FEATURED:
        seen.add(featured["symbol"])
        match = next((p for p in products if str(p.get("symbol")) == featured["symbol"]), None)
        out.append(
            {
                **featured,
                "description": (match or {}).get("description") or featured["label"],
                "contractType": (match or {}).get("contract_type"),
                "productId": (match or {}).get("id"),
            }
        )
    extras = []
    for product in products:
        symbol = str(product.get("symbol") or "")
        if symbol in seen or not _is_chart_product(product):
            continue
        extras.append(
            {
                "symbol": symbol,
                "label": product.get("description") or symbol,
                "kind": _kind(symbol),
                "description": product.get("description"),
                "contractType": product.get("contract_type"),
                "productId": product.get("id"),
            }
        )
    extras.sort(key=lambda item: (0 if item["kind"] == "gold" else 1, item["symbol"]))
    return out + extras[:40]


def tickers_for(symbols: list[str]) -> dict[str, Any]:
    quotes: dict[str, Any] = {}
    for symbol in symbols:
        raw = symbol.split(":")[-1].upper()
        if raw in {"GOLD", "XAU", "XAUUSD"}:
            raw = "XAUTUSD"
        try:
            ticker = _get(f"/v2/tickers/{raw}")
        except Exception:
            continue
        close = _to_float(ticker.get("close") or ticker.get("mark_price") or ticker.get("spot_price"))
        quotes[symbol] = {
            "instrument_token": ticker.get("product_id"),
            "last_price": close,
            "mark_price": _to_float(ticker.get("mark_price")),
            "currency": ticker.get("turnover_symbol") or ticker.get("settling_asset_symbol") or "USD",
            "ohlc": {
                "open": _to_float(ticker.get("open")),
                "high": _to_float(ticker.get("high")),
                "low": _to_float(ticker.get("low")),
                "close": close,
            },
            "volume": _to_float(ticker.get("volume")),
            "raw": ticker,
        }
    return quotes


def candles(symbol: str, interval: str = "60minute", days: int = 30) -> list[dict[str, Any]]:
    raw = symbol.split(":")[-1].upper()
    if raw in {"GOLD", "XAU", "XAUUSD"}:
        raw = "XAUTUSD"
    resolutions = {
        "minute": "1m",
        "3minute": "3m",
        "5minute": "5m",
        "15minute": "15m",
        "30minute": "30m",
        "60minute": "1h",
        "day": "1d",
    }
    if interval not in resolutions:
        raise ValueError(f"Unsupported Delta candle interval: {interval}")
    resolution = resolutions[interval]
    end = int(time.time())
    # Delta caps responses at 2000 bars. Request a bounded recent window,
    # leaving room for the currently forming candle and inclusive endpoints.
    start = end - min(days * 86400, INTERVAL_SECONDS[interval] * 1998)
    result = _get(
        "/v2/history/candles",
        params={"resolution": resolution, "symbol": raw, "start": start, "end": end},
    )
    rows = []
    for candle in result or []:
        ts = candle.get("time")
        date = datetime.fromtimestamp(int(ts), timezone.utc).isoformat() if ts is not None else ""
        rows.append(
            {
                "date": date,
                "open": _to_float(candle.get("open")),
                "high": _to_float(candle.get("high")),
                "low": _to_float(candle.get("low")),
                "close": _to_float(candle.get("close")),
                "volume": _to_float(candle.get("volume")),
            }
        )
    return sorted(rows, key=lambda row: row["date"])


def _to_float(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default
