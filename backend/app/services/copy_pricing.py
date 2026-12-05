"""Read-only Delta pricing for linear-contract copy execution and accounting."""
from __future__ import annotations

import math
from app.services.time_utils import parse_iso_datetime
from datetime import datetime, timezone
from typing import Any

from app.broker.delta.adapter import DeltaBrokerClient


class CopyPricingError(ValueError):
    """A supported contract or a fresh executable reference is unavailable."""


def finite_number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def paid_fee(payload: dict[str, Any]) -> float:
    """Select one paid-fee alias; preserve zero and negative maker rebates."""
    for key in ("paid_commission", "commission", "commission_amount", "fee", "fees"):
        value = finite_number(payload.get(key))
        if value is not None:
            return value
    return 0.0


def linear_contract_spec(product: dict[str, Any]) -> dict[str, Any]:
    """Validate Delta metadata. No inference from symbol names or default sizes."""
    multiplier = finite_number(product.get("contract_value"))
    tick = finite_number(product.get("tick_size"))
    settlement = product.get("settling_asset") or {}
    quote = product.get("quoting_asset") or {}
    currency = settlement.get("symbol") if isinstance(settlement, dict) else None
    quote_currency = quote.get("symbol") if isinstance(quote, dict) else None
    if (
        product.get("notional_type") != "vanilla"
        or product.get("contract_type") not in {"futures", "perpetual_futures", "call_options", "put_options"}
        or multiplier is None or multiplier <= 0
        or tick is None or tick <= 0
        or not currency or quote_currency != currency
    ):
        raise CopyPricingError("Delta contract metadata is missing or unsupported for linear P&L.")
    return {"contract_value": multiplier, "currency": currency, "tick_size": tick}


def _ticker_time(value: Any) -> datetime | None:
    number = finite_number(value)
    try:
        if number is not None:
            while number > 100_000_000_000:
                number /= 1000
            return datetime.fromtimestamp(number, timezone.utc)
        parsed = parse_iso_datetime(value)
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def prepare_copy_quote(symbol: str, credentials: dict[str, Any] | None = None) -> dict[str, Any]:
    """Fetch uncached public product/ticker data, raising CopyPricingError on failure.

    `price` is the mark, never yesterday's close or the underlying spot price.
    A persisted contract_value must come from this validation. Public reads use
    the credential environment when supplied, but never send authentication.
    """
    credentials = credentials or {}
    client = DeltaBrokerClient(
        api_key="", api_secret="",
        base_url=credentials.get("base_url") or "https://api.india.delta.exchange",
    )
    normalized = client._symbol(symbol)
    if not normalized or ":" in normalized or "/" in normalized or "?" in normalized:
        raise CopyPricingError("Invalid Delta product symbol.")
    try:
        product = client.product_metadata(normalized)
        if not isinstance(product, dict) or product.get("symbol") != normalized:
            raise CopyPricingError("Delta returned mismatched product metadata.")
        spec = linear_contract_spec(product)
        if product.get("state") != "live" or product.get("trading_status") != "operational":
            raise CopyPricingError("Delta product is not live and operational.")
        quote = client.quote(normalized).get(normalized) or {}
        ticker = quote.get("raw") or {}
        if ticker.get("symbol") != normalized or str(ticker.get("product_id")) != str(product.get("id")):
            raise CopyPricingError("Delta returned a mismatched ticker.")
        price = finite_number(ticker.get("mark_price"))
        if price is None or price <= 0:
            raise CopyPricingError("A fresh Delta mark price is unavailable.")
        observed_at = datetime.now(timezone.utc)
        timestamp = ticker.get("timestamp")
        if timestamp is not None:
            quoted_at = _ticker_time(timestamp)
            age = (observed_at - quoted_at).total_seconds() if quoted_at else None
            if age is None or age < -5 or age > 60:
                raise CopyPricingError("Delta ticker is stale or has an invalid timestamp.")
        return {**spec, "price": price, "price_source": "DELTA_PUBLIC_MARK", "observed_at": observed_at}
    except CopyPricingError:
        raise
    except Exception as exc:
        raise CopyPricingError("Fresh Delta pricing or contract metadata is unavailable.") from exc
