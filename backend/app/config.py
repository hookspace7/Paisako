"""Application configuration from environment variables."""
import os
from pathlib import Path

from dotenv import load_dotenv

# Load .env from multiple locations. Values already present in the shell keep
# priority, while later files can fill in keys missing from earlier files.
_base = Path(__file__).resolve().parent.parent  # backend/
_root = _base.parent  # trading-app/
_cwd = Path.cwd()
for p in [
    _root / ".env",           # trading-app/.env
    _base / ".env",           # backend/.env
    _cwd / ".env",            # cwd when running uvicorn (e.g. from backend/)
]:
    if p.exists():
        load_dotenv(p, override=False)


class Settings:
    """Application settings loaded from environment."""

    # Kite API
    KITE_API_KEY: str = os.getenv("KITE_API_KEY", "")
    KITE_API_SECRET: str = os.getenv("KITE_API_SECRET", "")
    KITE_REDIRECT_URI: str = os.getenv("KITE_REDIRECT_URI", "http://localhost:8000/api/auth/callback")
    # Login page: kite.zerodha.com (default) or https://kite.trade
    KITE_LOGIN_BASE: str = os.getenv("KITE_LOGIN_BASE", "https://kite.zerodha.com")

    # Delta Exchange
    DELTA_API_KEY: str = os.getenv("DELTA_API_KEY", "")
    DELTA_API_SECRET: str = os.getenv("DELTA_API_SECRET", "")
    DELTA_BASE_URL: str = os.getenv("DELTA_BASE_URL", "https://api.india.delta.exchange")
    DELTA_WHITELIST_IPS: str = os.getenv("DELTA_WHITELIST_IPS", "")

    # OpenAI
    OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY", "")

    # App
    FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:5173")
    SECRET_KEY: str = os.getenv("SECRET_KEY", "change-me-in-production")
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        "postgresql://tradehook:tradehook@127.0.0.1:55432/tradehook",
    )

    # Admin console. The account is created on startup only when ADMIN_PASSWORD is set.
    ADMIN_USERNAME: str = os.getenv("ADMIN_USERNAME", "admin").strip().lower()
    ADMIN_PASSWORD: str = os.getenv("ADMIN_PASSWORD", "")

    # Session
    SESSION_COOKIE_NAME: str = "tradehook_session"
    SESSION_MAX_AGE: int = 3600 * 8  # 8 hours
    ADMIN_COOKIE_NAME: str = "paisako_admin"
    ADMIN_SESSION_MAX_AGE: int = 3600 * 4
    # HTTPS frontends may call an API on another site (e.g. Vercel -> Railway).
    SESSION_COOKIE_SECURE: bool = os.getenv(
        "SESSION_COOKIE_SECURE", str(FRONTEND_URL.startswith("https://"))
    ).lower() == "true"
    SESSION_COOKIE_SAMESITE: str = os.getenv(
        "SESSION_COOKIE_SAMESITE", "none" if SESSION_COOKIE_SECURE else "lax"
    ).lower()

    if SESSION_COOKIE_SAMESITE not in {"lax", "strict", "none"}:
        raise ValueError("SESSION_COOKIE_SAMESITE must be lax, strict, or none")
    if SESSION_COOKIE_SAMESITE == "none" and not SESSION_COOKIE_SECURE:
        raise ValueError("SameSite=None requires SESSION_COOKIE_SECURE=true")


settings = Settings()
