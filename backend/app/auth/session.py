"""Session management for broker credentials."""
from __future__ import annotations

import secrets
from typing import Any, Dict, Optional

from fastapi import Request, Response
from itsdangerous import BadSignature, URLSafeTimedSerializer

from app.config import settings


_SERVER_SIDE_SESSIONS: Dict[str, Dict[str, Any]] = {}


def get_session_serializer() -> URLSafeTimedSerializer:
    """Create serializer for signing session data."""
    return URLSafeTimedSerializer(
        settings.SECRET_KEY,
        salt="kite-session",
        signer_kwargs={"key_derivation": "hmac", "digest_method": "sha256"},
    )


def _set_cookie(response: Response, payload: Any) -> None:
    serializer = get_session_serializer()
    signed = serializer.dumps(payload)
    response.set_cookie(
        key=settings.SESSION_COOKIE_NAME,
        value=signed,
        max_age=settings.SESSION_MAX_AGE,
        httponly=True,
        samesite=settings.SESSION_COOKIE_SAMESITE,
        secure=settings.SESSION_COOKIE_SECURE,
        path="/",
    )


def normalize_role(role: Any) -> str:
    value = str(role or "").strip().lower()
    return "host" if value == "host" else "subscriber"


def set_app_session(
    response: Response,
    *,
    user_id: str,
    role: str,
    user_name: str,
    extra: Optional[Dict[str, Any]] = None,
) -> None:
    payload: Dict[str, Any] = {
        "app_user_id": user_id,
        "role": normalize_role(role),
        "user_name": user_name,
        **(extra or {}),
    }
    _set_cookie(response, payload)


def merge_session(request: Request, response: Response, updates: Dict[str, Any]) -> None:
    current = get_session_payload(request) or {}
    _set_cookie(response, {**current, **updates})


def set_session(
    response: Response,
    access_token: str,
    role: str = "subscriber",
    extra: Optional[Dict[str, Any]] = None,
) -> None:
    """Store a Kite access token in a signed HTTP-only cookie."""
    _set_cookie(
        response,
        {
            "broker": "kite",
            "access_token": access_token,
            "role": normalize_role(role),
            **(extra or {}),
        },
    )


def set_delta_session(
    response: Response,
    *,
    api_key: str,
    api_secret: str,
    base_url: str,
    source: str = "manual",
    role: str = "subscriber",
    extra: Optional[Dict[str, Any]] = None,
) -> str:
    """Store Delta credentials server-side and sign only the session id."""
    session_id = secrets.token_urlsafe(32)
    _SERVER_SIDE_SESSIONS[session_id] = {
        "broker": "delta",
        "api_key": api_key,
        "api_secret": api_secret,
        "base_url": base_url,
        "role": normalize_role(role),
    }
    _set_cookie(
        response,
        {
            "broker": "delta",
            "session_id": session_id,
            "source": source,
            "role": normalize_role(role),
            "api_key_hint": f"{api_key[:4]}...{api_key[-4:]}" if len(api_key) > 8 else "***",
            **(extra or {}),
        },
    )
    return session_id


def get_session_payload(request: Request) -> Optional[Dict[str, Any]]:
    """Retrieve broker session metadata and credentials."""
    signed = request.cookies.get(settings.SESSION_COOKIE_NAME)
    if not signed:
        return None
    serializer = get_session_serializer()
    try:
        payload = serializer.loads(signed, max_age=settings.SESSION_MAX_AGE)
    except BadSignature:
        return None

    if isinstance(payload, str):
        return {"broker": "kite", "access_token": payload}
    if not isinstance(payload, dict):
        return None
    if payload.get("app_user_id") and payload.get("broker") in ("delta", "kite"):
        from app.services.user_service import load_delta_credentials, load_kite_credentials
        loader = load_delta_credentials if payload["broker"] == "delta" else load_kite_credentials
        current = loader(str(payload["app_user_id"]))
        if current:
            return {**payload, **current}
        return {key: value for key, value in payload.items()
                if key not in ("broker", "access_token", "api_key", "api_secret", "session_id", "source")}
    if payload.get("broker") == "delta":
        session_id = payload.get("session_id")
        credentials = _SERVER_SIDE_SESSIONS.get(session_id) if isinstance(session_id, str) else None
        if credentials:
            return {**payload, **credentials}
        restored = _restore_delta_credentials(payload)
        if restored:
            if isinstance(session_id, str):
                _SERVER_SIDE_SESSIONS[session_id] = restored
            return {**payload, **restored}
        if payload.get("app_user_id"):
            return {k: v for k, v in payload.items() if k != "broker"}
        return None
    if not payload.get("broker") and payload.get("app_user_id"):
        restored = _restore_delta_credentials(payload)
        if restored:
            return {**payload, **restored}
    return payload


def _restore_delta_credentials(payload: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    user_id = payload.get("app_user_id")
    if not user_id:
        return None
    from app.services.user_service import load_delta_credentials

    return load_delta_credentials(str(user_id))


def attach_user_session(
    response: Response,
    *,
    user_id: str,
    role: str,
    user_name: str,
) -> Optional[str]:
    """Write the app session and restore a previously linked Delta account."""
    from app.services.user_service import load_delta_credentials, load_kite_credentials

    extra = {"app_user_id": user_id, "user_name": user_name}
    creds = load_delta_credentials(user_id)
    if creds:
        set_delta_session(
            response,
            api_key=creds["api_key"],
            api_secret=creds["api_secret"],
            base_url=creds["base_url"],
            source="stored",
            role=role,
            extra=extra,
        )
        return "delta"
    kite = load_kite_credentials(user_id)
    if kite:
        set_session(response, kite["access_token"], role=role, extra=extra)
        return "kite"
    set_app_session(response, user_id=user_id, role=role, user_name=user_name)
    return None


def get_session(request: Request) -> Optional[str]:
    """Retrieve the legacy Kite token or a stable user key for other brokers."""
    payload = get_session_payload(request)
    if not payload:
        return None
    if payload.get("broker") == "kite":
        token = payload.get("access_token")
        return token if isinstance(token, str) else None
    if payload.get("broker") == "delta":
        api_key = payload.get("api_key")
        return f"delta:{api_key}" if isinstance(api_key, str) else None
    return payload.get("app_user_id") if isinstance(payload.get("app_user_id"), str) else None


def clear_session(response: Response, request: Optional[Request] = None) -> None:
    """Remove session cookie."""
    if request is not None:
        payload = get_session_payload(request)
        if payload and payload.get("broker") == "delta":
            session_id = payload.get("session_id")
            if isinstance(session_id, str):
                _SERVER_SIDE_SESSIONS.pop(session_id, None)
    response.delete_cookie(
        key=settings.SESSION_COOKIE_NAME,
        samesite=settings.SESSION_COOKIE_SAMESITE,
        secure=settings.SESSION_COOKIE_SECURE,
        httponly=True,
        path="/",
    )
