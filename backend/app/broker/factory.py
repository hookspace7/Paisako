"""Broker factory — resolves a broker name + credentials to a BrokerClient."""
from __future__ import annotations

from typing import Any, Callable, Dict, Optional

from app.broker.base import BrokerClient


def _make_kite(access_token: str) -> BrokerClient:
    from app.broker.kite.adapter import KiteBrokerClient
    return KiteBrokerClient(access_token)


def _make_delta(credentials: Dict[str, Any]) -> BrokerClient:
    from app.broker.delta.adapter import DeltaBrokerClient
    return DeltaBrokerClient(
        api_key=credentials["api_key"],
        api_secret=credentials["api_secret"],
        base_url=credentials.get("base_url", "https://api.india.delta.exchange"),
    )


_ADAPTERS: Dict[str, Callable[[Any], BrokerClient]] = {
    "kite": _make_kite,
    "delta": _make_delta,
}

DEFAULT_BROKER = "kite"


def create_broker_client(
    access_token: str,
    broker: str = DEFAULT_BROKER,
    credentials: Optional[Dict[str, Any]] = None,
) -> BrokerClient:
    """Instantiate the correct :class:`BrokerClient` for *broker*."""
    factory = _ADAPTERS.get(broker)
    if factory is None:
        available = ", ".join(sorted(_ADAPTERS))
        raise ValueError(
            f"Unknown broker {broker!r}. Available: {available}"
        )
    return factory(credentials if broker == "delta" else access_token)
