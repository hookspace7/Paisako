"""Broker authentication and session management."""
from typing import Optional

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from app.auth.session import (
    attach_user_session,
    clear_session,
    get_session,
    get_session_payload,
    normalize_role,
    set_delta_session,
    set_session,
)
from app.config import settings
from app.broker.kite.auth import exchange_request_token, get_login_url, logout
from app.services.user_service import authenticate_user, create_user, get_user_by_id, mark_broker_linked

router = APIRouter()


class AccountAuthRequest(BaseModel):
    email: str
    password: str
    full_name: Optional[str] = None
    role: Optional[str] = "subscriber"
    mobile_number: Optional[str] = None
    country: Optional[str] = None
    trading_experience: Optional[str] = None


class DeltaLoginRequest(BaseModel):
    api_key: Optional[str] = None
    api_secret: Optional[str] = None
    base_url: Optional[str] = None
    role: Optional[str] = "subscriber"


@router.post("/signup")
async def signup(body: AccountAuthRequest, response: Response):
    try:
        user = create_user(
            email=body.email,
            password=body.password,
            full_name=body.full_name or "",
            role=normalize_role(body.role),
            mobile_number=body.mobile_number,
            country=body.country,
            trading_experience=body.trading_experience,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not create account: {exc}") from exc
    return {
        "authenticated": False,
        "approval_status": user["approval_status"],
        "user": {"email": user["email"], "user_name": user["user_name"], "role": user["role"]},
    }


def ensure_approved(user: dict) -> None:
    status = user.get("approval_status")
    if status == "PENDING":
        raise HTTPException(
            status_code=403,
            detail="Your account is waiting for approval. You can sign in once an admin approves it.",
            headers={"X-Error-Code": "ACCOUNT_PENDING"},
        )
    if status != "APPROVED":
        raise HTTPException(
            status_code=403,
            detail="Your account request was not approved. Contact support if you think this is a mistake.",
            headers={"X-Error-Code": "ACCOUNT_REJECTED"},
        )


@router.post("/login")
async def password_login(body: AccountAuthRequest, request: Request, response: Response):
    from app.routers.admin import sign_in_admin
    from app.services.admin_service import is_admin_username

    if is_admin_username(body.email):
        admin = sign_in_admin(request, response, body.email, body.password)
        return {"authenticated": False, "admin": admin, "redirect": "/admin"}
    try:
        user = authenticate_user(email=body.email, password=body.password)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except Exception as extra:
        raise HTTPException(status_code=500, detail=f"Could not log in: {extra}") from extra
    ensure_approved(user)
    broker = attach_user_session(
        response,
        user_id=user["user_id"],
        role=user["role"],
        user_name=user["user_name"],
    )
    if broker:
        user["broker"] = broker
        user["broker_linked"] = True
    return {"authenticated": True, "user": user}


@router.get("/config")
async def auth_config():
    """Check if Kite is configured. Does not expose secrets."""
    try:
        from app.config import settings
        has_keys = bool(settings.KITE_API_KEY and settings.KITE_API_SECRET)
        has_delta_keys = bool(settings.DELTA_API_KEY and settings.DELTA_API_SECRET)
        return {
            "configured": has_keys,
            "delta_available": True,
            "delta_configured": has_delta_keys,
            "delta_message": "Delta Exchange host account configured" if has_delta_keys else "Add DELTA_API_KEY and DELTA_API_SECRET to .env, or enter keys manually.",
            "message": "Kite API keys configured" if has_keys else "Add KITE_API_KEY and KITE_API_SECRET to .env (copy from .env.example)",
        }
    except Exception as e:
        import logging
        logging.exception("auth_config failed")
        return {"configured": False, "message": f"Backend error: {e!r}"}


@router.get("/kite-login")
async def kite_login(role: Optional[str] = "subscriber"):
    """Redirect user to Kite OAuth login page."""
    from app.config import settings
    if not settings.KITE_API_KEY or not settings.KITE_API_SECRET:
        from fastapi.responses import JSONResponse
        return JSONResponse(
            status_code=500,
            content={
                "detail": "Kite API not configured. Copy .env.example to .env and add KITE_API_KEY and KITE_API_SECRET.",
                "hint": "Create trading-app/.env with your keys from developers.kite.trade",
            },
        )
    url = get_login_url()
    redirect = RedirectResponse(url=url)
    redirect.set_cookie(
        key="tradehook_pending_role",
        value=normalize_role(role),
        max_age=600,
        httponly=True,
        samesite="lax",
        path="/",
    )
    return redirect


@router.get("/callback")
async def auth_callback(
    request: Request,
    response: Response,
    request_token: Optional[str] = None,
    action: Optional[str] = None,
    status: Optional[str] = None,
):
    """
    Handle OAuth callback from Kite.
    Exchange request_token for access_token and redirect to frontend.
    """
    if action == "login" and status == "success" and request_token:
        try:
            data = exchange_request_token(request_token)
            access_token = data["access_token"]
            token_preview = f"{access_token[:8]}...{access_token[-4:]}" if len(access_token) > 12 else "***"
            print(f"[Kite Auth] Token received: {token_preview} | Redirecting to {settings.FRONTEND_URL}/dashboard")
            pending_role = normalize_role(request.cookies.get("tradehook_pending_role"))
            current = get_session_payload(request) or {}
            extra = {}
            if current.get("app_user_id"):
                extra = {
                    "app_user_id": current["app_user_id"],
                    "user_name": current.get("user_name"),
                }
                mark_broker_linked(str(current["app_user_id"]), "KITE", token_preview,
                    credentials={"access_token": access_token})
                pending_role = normalize_role(current.get("role") or pending_role)
            home = "/account?broker=connected" if current.get("app_user_id") else ("/dashboard" if pending_role == "host" else "/discover")
            redirect = RedirectResponse(
                url=f"{settings.FRONTEND_URL}{home}",
                status_code=302,
            )
            set_session(redirect, access_token, role=pending_role, extra=extra)
            redirect.delete_cookie("tradehook_pending_role", path="/")
            return redirect
        except Exception as e:
            print(f"[Kite Auth] Token exchange failed: {e}")
            return RedirectResponse(
                url=f"{settings.FRONTEND_URL}/?error=auth_failed",
                status_code=302,
            )
    return RedirectResponse(
        url=f"{settings.FRONTEND_URL}/?error=cancelled",
        status_code=302,
    )


_server_ips_cache: dict[str, object] = {"at": 0.0, "ips": []}


@router.get("/delta/server-ips")
def delta_server_ips():
    """Public IPs Delta will see for this server, for the user's API key whitelist."""
    import time

    import requests

    configured = [ip.strip() for ip in settings.DELTA_WHITELIST_IPS.split(",") if ip.strip()]
    if configured:
        return {"ips": configured, "source": "configured"}
    if time.time() - float(_server_ips_cache["at"]) < 600 and _server_ips_cache["ips"]:
        return {"ips": _server_ips_cache["ips"], "source": "detected"}
    ips: list[str] = []
    for url in ("https://api.ipify.org", "https://api6.ipify.org"):
        try:
            value = requests.get(url, timeout=3).text.strip()
            if value and value not in ips and len(value) <= 45:
                ips.append(value)
        except requests.RequestException:
            continue
    _server_ips_cache.update(at=time.time(), ips=ips)
    return {"ips": ips, "source": "detected"}


@router.post("/delta-login")
async def delta_login(body: DeltaLoginRequest, request: Request, response: Response):
    """Link a Delta Exchange API key to the signed-in app user."""
    from app.broker.delta.adapter import DeltaBrokerClient

    current = get_session_payload(request) or {}
    if not current.get("app_user_id"):
        raise HTTPException(status_code=401, detail="Log in to Tradehook first, then connect Delta.")
    ensure_approved(get_user_by_id(str(current["app_user_id"])) or {})
    api_key = (body.api_key or "").strip()
    api_secret = (body.api_secret or "").strip()
    if not api_key or not api_secret:
        raise HTTPException(
            status_code=400,
            detail="Enter your own Delta API key and secret. Shared server credentials cannot be linked to a user.",
        )
    base_url = (body.base_url or settings.DELTA_BASE_URL).rstrip("/")
    if base_url not in {"https://api.india.delta.exchange", "https://api.delta.exchange", "https://cdn-ind.testnet.deltaex.org", "https://testnet-api.delta.exchange"}:
        raise HTTPException(status_code=400, detail="Choose an official Delta Exchange API endpoint.")
    broker = DeltaBrokerClient(api_key, api_secret, base_url)
    try:
        broker.verify()
        profile = broker.profile()
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Delta rejected the API key: {exc}") from exc
    extra = {
        "app_user_id": current["app_user_id"],
        "user_name": current.get("user_name") or profile.get("user_name"),
    }
    try:
        mark_broker_linked(
            str(current["app_user_id"]),
            "DELTA_EXCHANGE",
            f"{api_key[:4]}...",
            credentials={"api_key": api_key, "api_secret": api_secret, "base_url": base_url, "broker_user_id": profile.get("user_id") if profile.get("user_id") != "delta-account" else None},
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    role = normalize_role(current.get("role") or body.role)
    set_delta_session(
        response,
        api_key=api_key,
        api_secret=api_secret,
        base_url=base_url,
        source="stored",
        role=role,
        extra=extra,
    )
    user = get_user_by_id(str(current["app_user_id"]))
    return {
        "authenticated": True,
        "user": {
            **(user or {}),
            "user_id": (user or {}).get("user_id") or current.get("app_user_id"),
            "user_name": (user or {}).get("user_name") or current.get("user_name") or profile.get("user_name"),
            "broker": "delta",
            "role": role,
            "broker_linked": True,
        },
    }


@router.post("/logout")
async def auth_logout(request: Request, response: Response):
    """Logout and invalidate broker session."""
    payload = get_session_payload(request)
    access_token = payload.get("access_token") if payload and payload.get("broker") == "kite" else None
    if isinstance(access_token, str):
        try:
            logout(access_token)
        except Exception:
            pass
    clear_session(response, request)
    return {"status": "ok"}


@router.get("/status")
async def auth_status(request: Request):
    """Check if user is authenticated. App account is enough; broker is optional."""
    try:
        payload = get_session_payload(request)
        if not payload:
            return {"authenticated": False}
        app_user_id = payload.get("app_user_id")
        if app_user_id:
            user = get_user_by_id(str(app_user_id))
            if not user or user.get("approval_status") != "APPROVED":
                return {"authenticated": False}
            user["broker"] = payload.get("broker") or user.get("broker")
            user["broker_linked"] = bool(user.get("broker") or user.get("broker_linked") or payload.get("broker"))
            return {"authenticated": True, "user": user}
        if not payload.get("broker"):
            return {"authenticated": False}
        return {
            "authenticated": True,
            "user": {
                "user_id": payload.get("user_id") or payload.get("session_id") or "broker-user",
                "user_name": payload.get("user_name") or "Trader",
                "broker": payload.get("broker"),
                "role": normalize_role(payload.get("role")),
                "broker_linked": True,
            },
        }
    except Exception:
        import logging
        logging.exception("auth_status failed")
        return {"authenticated": False}
