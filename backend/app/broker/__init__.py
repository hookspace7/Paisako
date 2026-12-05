"""Broker abstraction layer.

Public surface
--------------
- :class:`BrokerClient` — the ABC every adapter must implement.
- :func:`create_broker_client` — factory to get the right adapter.
- :mod:`models` — broker-agnostic enums (``OrderVariety``, etc.).
"""
from app.broker.base import BrokerClient
from app.broker.factory import create_broker_client

__all__ = ["BrokerClient", "create_broker_client"]
