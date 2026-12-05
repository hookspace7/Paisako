"""Kite Connect API wrapper — DEPRECATED.

All new code should use :mod:`app.broker` instead.  This module remains
as a thin redirect so existing imports keep working during the migration.
"""
from app.broker.kite.auth import (          # noqa: F401
    exchange_request_token,
    generate_checksum,
    get_login_url,
    logout,
)
from app.broker.factory import create_broker_client  # noqa: F401
