"""Kite-specific OAuth helpers.

These are broker-specific and do *not* go through the generic
:class:`BrokerClient` interface because authentication flows differ
fundamentally between brokers (OAuth vs TOTP vs API-key-only, etc.).
"""
from __future__ import annotations

import hashlib
from typing import Any

from kiteconnect import KiteConnect

from app.config import settings


def generate_checksum(api_key: str, request_token: str, api_secret: str) -> str:
    """SHA-256 checksum for Kite token exchange."""
    return hashlib.sha256(
        f"{api_key}{request_token}{api_secret}".encode()
    ).hexdigest()


def get_login_url() -> str:
    """Kite OAuth login URL for redirect."""
    base = settings.KITE_LOGIN_BASE.rstrip("/")
    return f"{base}/connect/login?api_key={settings.KITE_API_KEY}&v=3"


def exchange_request_token(request_token: str) -> dict[str, Any]:
    """Exchange a Kite request-token for an access-token.

    Returns the full session dict including ``access_token``.
    """
    kite = KiteConnect(api_key=settings.KITE_API_KEY)
    data = kite.generate_session(request_token, api_secret=settings.KITE_API_SECRET)
    return data


def logout(access_token: str) -> bool:
    """Invalidate access token with Kite."""
    kite = KiteConnect(api_key=settings.KITE_API_KEY)
    kite.invalidate_access_token(access_token)
    return True
