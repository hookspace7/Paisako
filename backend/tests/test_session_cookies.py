"""Cookie regression tests; no database or broker connections required."""
from http.cookies import SimpleCookie
import runpy
from pathlib import Path

import dotenv
import pytest
from fastapi import Request, Response

from app.auth import session


@pytest.mark.parametrize("frontend,secure,samesite", [
    ("http://localhost:5173", False, "lax"),
    ("https://paisako-gwsm.vercel.app", True, "none"),
])
def test_cookie_defaults_follow_frontend_scheme(monkeypatch, frontend, secure, samesite):
    monkeypatch.setattr(dotenv, "load_dotenv", lambda *args, **kwargs: None)
    monkeypatch.setenv("FRONTEND_URL", frontend)
    monkeypatch.delenv("SESSION_COOKIE_SECURE", raising=False)
    monkeypatch.delenv("SESSION_COOKIE_SAMESITE", raising=False)
    config = runpy.run_path(str(Path(session.__file__).parents[1] / "config.py"))
    assert config["settings"].SESSION_COOKIE_SECURE is secure
    assert config["settings"].SESSION_COOKIE_SAMESITE == samesite


def test_cross_site_cookie_requires_https(monkeypatch):
    monkeypatch.setattr(dotenv, "load_dotenv", lambda *args, **kwargs: None)
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "false")
    monkeypatch.setenv("SESSION_COOKIE_SAMESITE", "none")
    with pytest.raises(ValueError, match="requires SESSION_COOKIE_SECURE=true"):
        runpy.run_path(str(Path(session.__file__).parents[1] / "config.py"))


@pytest.mark.parametrize("secure,samesite", [(False, "lax"), (True, "none")])
def test_account_session_round_trip_and_logout(monkeypatch, secure, samesite):
    monkeypatch.setattr(session.settings, "SESSION_COOKIE_SECURE", secure)
    monkeypatch.setattr(session.settings, "SESSION_COOKIE_SAMESITE", samesite)
    monkeypatch.setattr(session, "_restore_delta_credentials", lambda payload: None)
    response = Response()
    session.set_app_session(response, user_id="test-user", role="subscriber", user_name="Test")
    cookie = SimpleCookie(response.headers["set-cookie"])[session.settings.SESSION_COOKIE_NAME]
    assert cookie["samesite"] == samesite
    assert bool(cookie["secure"]) is secure
    assert cookie["httponly"]
    assert cookie["path"] == "/"

    request = Request({
        "type": "http",
        "headers": [(b"cookie", f"{cookie.key}={cookie.value}".encode())],
    })
    assert session.get_session_payload(request)["app_user_id"] == "test-user"

    logout_response = Response()
    session.clear_session(logout_response, request)
    expired = SimpleCookie(logout_response.headers["set-cookie"])[cookie.key]
    assert expired["max-age"] == "0"
    assert expired["samesite"] == samesite
    assert bool(expired["secure"]) is secure


def test_tampered_cookie_is_rejected():
    request = Request({
        "type": "http",
        "headers": [(b"cookie", f"{session.settings.SESSION_COOKIE_NAME}=invalid".encode())],
    })
    assert session.get_session_payload(request) is None
