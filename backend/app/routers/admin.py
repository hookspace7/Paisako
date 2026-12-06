"""Admin console: sign-in and new-account approvals."""
from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from itsdangerous import BadSignature, URLSafeTimedSerializer
from pydantic import BaseModel

from app.config import settings
from app.services import admin_service

router = APIRouter()

_FAILED_LOGINS: dict[str, list[float]] = {}
_LOCKOUT_WINDOW = 300
_LOCKOUT_ATTEMPTS = 5


class AdminLoginRequest(BaseModel):
    username: str
    password: str


class ReviewRequest(BaseModel):
    note: Optional[str] = None


def _serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(settings.SECRET_KEY, salt="admin-session")


def _set_admin_cookie(response: Response, admin_id: str) -> None:
    response.set_cookie(
        key=settings.ADMIN_COOKIE_NAME,
        value=_serializer().dumps({"admin_id": admin_id}),
        max_age=settings.ADMIN_SESSION_MAX_AGE,
        httponly=True,
        samesite=settings.SESSION_COOKIE_SAMESITE,
        secure=settings.SESSION_COOKIE_SECURE,
        path="/",
    )


def require_admin(request: Request) -> dict:
    signed = request.cookies.get(settings.ADMIN_COOKIE_NAME)
    if not signed:
        raise HTTPException(status_code=401, detail="Admin sign-in required.")
    try:
        payload = _serializer().loads(signed, max_age=settings.ADMIN_SESSION_MAX_AGE)
    except BadSignature:
        raise HTTPException(status_code=401, detail="Admin sign-in required.")
    admin = admin_service.get_admin(str(payload.get("admin_id", "")))
    if not admin:
        raise HTTPException(status_code=401, detail="Admin sign-in required.")
    return admin


def _client_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def sign_in_admin(request: Request, response: Response, username: str, password: str) -> dict:
    key = _client_key(request)
    now = time.time()
    recent = [at for at in _FAILED_LOGINS.get(key, []) if now - at < _LOCKOUT_WINDOW]
    if len(recent) >= _LOCKOUT_ATTEMPTS:
        raise HTTPException(status_code=429, detail="Too many failed attempts. Wait a few minutes and try again.")
    try:
        admin = admin_service.authenticate_admin(username, password)
    except ValueError as exc:
        _FAILED_LOGINS[key] = [*recent, now]
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    _FAILED_LOGINS.pop(key, None)
    _set_admin_cookie(response, admin["admin_id"])
    return admin


@router.post("/login")
def admin_login(body: AdminLoginRequest, request: Request, response: Response):
    return {"authenticated": True, "admin": sign_in_admin(request, response, body.username, body.password)}


@router.post("/logout")
def admin_logout(response: Response):
    response.delete_cookie(
        key=settings.ADMIN_COOKIE_NAME,
        samesite=settings.SESSION_COOKIE_SAMESITE,
        secure=settings.SESSION_COOKIE_SECURE,
        httponly=True,
        path="/",
    )
    return {"status": "ok"}


@router.get("/me")
def admin_me(request: Request):
    try:
        admin = require_admin(request)
    except HTTPException:
        return {"authenticated": False}
    return {"authenticated": True, "admin": admin}


@router.get("/users")
def admin_users(status: str = "PENDING", admin: dict = Depends(require_admin)):
    try:
        users = admin_service.list_users(status)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"users": users, "counts": admin_service.approval_counts()}


def _review(user_id: str, decision: str, body: ReviewRequest, admin: dict):
    try:
        admin_service.review_user(user_id, decision=decision, admin_username=admin["username"], note=body.note)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"status": decision, "counts": admin_service.approval_counts()}


@router.post("/users/{user_id}/approve")
def approve_user(user_id: str, body: ReviewRequest = ReviewRequest(), admin: dict = Depends(require_admin)):
    return _review(user_id, "APPROVED", body, admin)


@router.post("/users/{user_id}/reject")
def reject_user(user_id: str, body: ReviewRequest = ReviewRequest(), admin: dict = Depends(require_admin)):
    return _review(user_id, "REJECTED", body, admin)
