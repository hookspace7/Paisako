"""Auth dependencies for protected routes."""
from fastapi import HTTPException, Request

from app.auth.session import get_session, get_session_payload
from app.broker import BrokerClient, create_broker_client
from app.services.user_service import get_user_by_id


def get_current_user(request: Request) -> dict:
    payload = get_session_payload(request)
    if not payload or not payload.get("app_user_id"):
        raise HTTPException(status_code=401, detail="Please sign up or log in first.")
    user = get_user_by_id(str(payload["app_user_id"]))
    if not user:
        raise HTTPException(status_code=401, detail="Please sign up or log in first.")
    if user.get("approval_status") != "APPROVED":
        raise HTTPException(status_code=403, detail="Your account is not approved yet.")
    return {
        **payload,
        **user,
        "app_user_id": user["user_id"],
        "broker": payload.get("broker") or user.get("broker"),
        "broker_linked": bool(payload.get("broker") or user.get("broker") or user.get("broker_linked")),
    }


def get_access_token(request: Request) -> str:
    """Dependency that extracts access token from session. Raises 401 if not authenticated."""
    token = get_session(request)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return token


def get_broker(request: Request) -> BrokerClient:
    """Dependency that provides an authenticated broker client."""
    payload = get_session_payload(request) or {}
    if payload.get("broker"):
        broker = payload.get("broker", "kite")
        token = payload.get("access_token") or get_session(request) or ""
        try:
            return create_broker_client(token, broker=broker, credentials=payload)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    user_id = payload.get("app_user_id")
    if user_id:
        from app.services.user_service import load_delta_credentials, load_kite_credentials

        creds = load_delta_credentials(str(user_id))
        if creds:
            try:
                return create_broker_client("", broker="delta", credentials=creds)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))
        kite = load_kite_credentials(str(user_id))
        if kite:
            try:
                return create_broker_client(kite["access_token"], broker="kite")
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))
    raise HTTPException(status_code=409, detail="Connect a broker account before using live trading features.")
