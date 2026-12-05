"""Consistent public API errors without leaking internal exception details."""
from __future__ import annotations

from typing import Any
from uuid import uuid4


STATUS_CODES = {
    400: "INVALID_REQUEST",
    401: "AUTH_REQUIRED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    422: "INVALID_REQUEST",
    429: "RATE_LIMITED",
    502: "UPSTREAM_ERROR",
    503: "SERVICE_UNAVAILABLE",
}


def request_id() -> str:
    return uuid4().hex[:12]


def error_body(
    message: str,
    *,
    status_code: int,
    reference: str,
    code: str | None = None,
    action: str | None = None,
) -> dict[str, Any]:
    error = {
        "code": code or STATUS_CODES.get(status_code, "REQUEST_FAILED"),
        "message": message,
        "reference": reference,
    }
    if action:
        error["action"] = action
    # Keep detail for compatibility with existing clients while exposing a
    # structured error object for new screens.
    return {"detail": message, "error": error}


def broker_error(exc: Exception) -> tuple[int, str, str, str | None]:
    """Map sanitized broker adapter failures to actionable public errors."""
    raw = str(exc).strip()
    text = raw.lower()
    if "whitelist" in text or "not on the key's ip" in text:
        return 403, raw or "Delta blocked this API key because the current IP is not allowed.", "BROKER_IP_BLOCKED", "UPDATE_BROKER_KEY"
    if any(term in text for term in ("invalid api", "invalid_api", "unauthorized", "authentication", "signature", "api key")):
        return 401, "Delta rejected the connected API credentials. Reconnect the broker account and try again.", "BROKER_AUTH_FAILED", "RECONNECT_BROKER"
    if any(term in text for term in ("rate limit", "too many requests", "429")):
        return 429, "Delta is receiving too many requests. Wait a moment, then sync again.", "BROKER_RATE_LIMITED", "RETRY"
    if any(term in text for term in ("unreachable", "timeout", "timed out", "connection", "temporarily unavailable", "503", "502", "504")):
        return 503, "Delta is temporarily unavailable. Your stored performance data is safe; retry the sync shortly.", "BROKER_UNAVAILABLE", "RETRY"
    return 502, "Delta could not complete the performance sync. Retry, or reconnect the broker if the problem continues.", "BROKER_SYNC_FAILED", "RETRY"
