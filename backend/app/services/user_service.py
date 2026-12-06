"""App user signup, password login, and role persistence."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from cryptography.fernet import Fernet, InvalidToken
from itsdangerous import BadSignature, URLSafeSerializer
from psycopg2 import IntegrityError

from app.config import settings
from app.db.database import get_db
from app.auth.session import normalize_role

_BROKER_ALIAS = {
    "DELTA_EXCHANGE": "delta",
    "KITE": "kite",
    "delta": "delta",
    "kite": "kite",
}
_FERNET_PREFIX = "enc1:"


def _cred_serializer() -> URLSafeSerializer:
    return URLSafeSerializer(settings.SECRET_KEY, salt="linked-broker-creds")


def _fernet() -> Fernet:
    digest = hashlib.sha256(settings.SECRET_KEY.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _dump_credentials(payload: dict[str, Any]) -> str:
    token = _fernet().encrypt(json.dumps(payload).encode("utf-8")).decode("ascii")
    return f"{_FERNET_PREFIX}{token}"


def _load_credentials_blob(blob: str | None) -> dict[str, Any] | None:
    if not blob:
        return None
    if blob.startswith(_FERNET_PREFIX):
        try:
            raw = _fernet().decrypt(blob[len(_FERNET_PREFIX):].encode("ascii"))
            data = json.loads(raw.decode("utf-8"))
        except (InvalidToken, ValueError, json.JSONDecodeError):
            return None
        return data if isinstance(data, dict) else None
    try:
        data = _cred_serializer().loads(blob)
    except BadSignature:
        return None
    return data if isinstance(data, dict) else None


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return f"{salt}${digest}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored or "$" not in stored:
        return False
    salt, digest = stored.split("$", 1)
    check = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return hmac.compare_digest(check, digest)


def _username_from_email(email: str) -> str:
    base = "".join(ch for ch in email.split("@")[0].lower() if ch.isalnum() or ch == "_") or "user"
    return f"{base}-{secrets.token_hex(3)}"


TRADING_EXPERIENCE = {
    "BEGINNER": "Less than 1 year",
    "INTERMEDIATE": "1 to 3 years",
    "EXPERIENCED": "More than 3 years",
}


def _normalize_mobile(value: str | None) -> str | None:
    raw = (value or "").strip()
    if not raw:
        return None
    digits = "".join(ch for ch in raw if ch.isdigit())
    if not 8 <= len(digits) <= 15:
        raise ValueError("Enter a valid mobile number.")
    return f"+{digits}" if raw.startswith("+") else digits


def create_user(
    *,
    email: str,
    password: str,
    full_name: str,
    role: str,
    mobile_number: str | None = None,
    country: str | None = None,
    trading_experience: str | None = None,
) -> dict[str, Any]:
    role = normalize_role(role)
    email = email.strip().lower()
    if not email or "@" not in email:
        raise ValueError("Enter a valid email address.")
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters.")
    mobile = _normalize_mobile(mobile_number)
    experience = (trading_experience or "").strip().upper() or None
    if experience and experience not in TRADING_EXPERIENCE:
        raise ValueError("Choose your trading experience.")
    country_code = (country or "IN").strip().upper()[:2] or "IN"
    name = full_name.strip() or email.split("@")[0]
    user_id = str(uuid4())
    username = _username_from_email(email)
    with get_db() as conn:
        try:
            existing = conn.execute("SELECT id FROM app_users WHERE email = ?", (email,)).fetchone()
            if existing:
                raise ValueError("An account with this email already exists.")
            if mobile and conn.execute("SELECT id FROM app_users WHERE mobile_number = ?", (mobile,)).fetchone():
                raise ValueError("An account with this mobile number already exists.")
            conn.execute(
                """
                INSERT INTO app_users (id, email, mobile_number, password_hash, interest, role, full_name, trading_mode, trading_experience)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (user_id, email, mobile, hash_password(password), "BECOME_A_HOST" if role == "host" else "FOLLOW_TRADERS", role, name, "MANUAL" if role == "host" else "AUTOMATED", experience),
            )
            conn.execute(
                """
                INSERT INTO user_profiles (user_id, full_name, username, display_name, country, timezone)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (user_id, name, username, name, country_code, "Asia/Kolkata"),
            )
            if role == "host":
                profile_id = str(uuid4())
                conn.execute(
                    """
                    INSERT INTO host_profiles
                    (id, user_id, username, display_name, bio, trading_experience, trading_style,
                     markets_traded, risk_level, broker_verified, host_status, verification_status, followers)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        profile_id,
                        user_id,
                        username,
                        name,
                        "Live host account.",
                        TRADING_EXPERIENCE.get(experience or "", "Live"),
                        "Copy trading host",
                        '["CRYPTO","FUTURES"]',
                        "MEDIUM",
                        0,
                        "ACTIVE",
                        "UNVERIFIED",
                        0,
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO host_performance_snapshots
                    (id, host_profile_id, source, return_7d, return_30d, return_90d, return_6m, return_1y,
                     return_all_time, total_trades, winning_trades, losing_trades, win_rate, average_winner,
                     average_loser, profit_factor, max_drawdown, current_drawdown, average_duration, average_risk,
                     best_trade, worst_trade, total_realized_pnl, risk_adjusted_return, consistency_score,
                     track_record_length)
                    VALUES (?, ?, 'PAPER', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '—', 0, 0, 0, 0, 0, 0, 'New host')
                    """,
                    (f"perf-{username}", profile_id),
                )
                conn.execute(
                    """
                    INSERT INTO trader_score_snapshots
                    (id, host_profile_id, score, risk_adjusted_component, drawdown_component,
                     consistency_component, profit_factor_component, track_record_component,
                     trade_frequency_component, copyability_component, risk_discipline_component)
                    VALUES (?, ?, 50, 0, 0, 0, 0, 0, 0, 0, 0)
                    """,
                    (f"score-{username}", profile_id),
                )
            conn.commit()
        except IntegrityError as exc:
            raise ValueError("An account with this email or mobile number already exists.") from exc
    return get_user_by_id(user_id)


def complete_onboarding(user_id: str) -> None:
    with get_db() as conn:
        conn.execute("""UPDATE app_users SET onboarding_completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND onboarding_completed_at IS NULL""", (user_id,))
        conn.commit()


def authenticate_user(*, email: str, password: str) -> dict[str, Any]:
    email = email.strip().lower()
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT u.id, u.email, u.password_hash, u.role, COALESCE(p.display_name, u.full_name, u.email) AS display_name
            FROM app_users u
            LEFT JOIN user_profiles p ON p.user_id = u.id
            WHERE u.email = ?
            """,
            (email,),
        ).fetchone()
    if not row or not verify_password(password, row["password_hash"]):
        raise ValueError("Invalid email or password.")
    return get_user_by_id(row["id"])


def get_user_by_id(user_id: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT u.id, u.email, u.role, u.trading_mode, COALESCE(p.display_name, u.full_name, u.email) AS display_name,
                   p.username, u.onboarding_completed_at, u.approval_status,
                   (
                     SELECT lb.broker FROM linked_brokers lb
                     WHERE lb.user_id = u.id AND lb.status = 'CONNECTED'
                     ORDER BY lb.created_at DESC
                     LIMIT 1
                   ) AS linked_broker
            FROM app_users u
            LEFT JOIN user_profiles p ON p.user_id = u.id
            WHERE u.id = ?
            """,
            (user_id,),
        ).fetchone()
    if not row:
        return None
    linked = row["linked_broker"]
    return {
        "user_id": row["id"],
        "user_name": row["display_name"],
        "email": row["email"],
        "username": row["username"],
        "role": normalize_role(row["role"]),
        "trading_mode": row["trading_mode"],
        "broker": _BROKER_ALIAS.get(str(linked or ""), None),
        "broker_linked": bool(linked),
        "onboarding_complete": bool(row["onboarding_completed_at"] or linked),
        "approval_status": row["approval_status"],
    }


def list_linked_broker_codes(user_id: str) -> list[str]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT broker FROM linked_brokers WHERE user_id = ? AND status = 'CONNECTED'",
            (user_id,),
        ).fetchall()
    return [str(row["broker"]) for row in rows]


def account_settings(user_id: str) -> dict[str, Any]:
    with get_db() as conn:
        profile = conn.execute("""SELECT u.id AS user_id, u.email, u.role, u.created_at,
            COALESCE(p.full_name, u.full_name, u.email) AS full_name,
            COALESCE(p.display_name, u.full_name, u.email) AS display_name,
            p.username, p.profile_photo_url, p.country, p.timezone
            FROM app_users u LEFT JOIN user_profiles p ON p.user_id = u.id WHERE u.id = ?""", (user_id,)).fetchone()
        conn.execute("INSERT INTO account_preferences (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING", (user_id,))
        preferences = conn.execute("SELECT * FROM account_preferences WHERE user_id = ?", (user_id,)).fetchone()
        brokers = conn.execute("""SELECT broker, status, api_key_hint, base_url, created_at,
            last_synced_at, last_error FROM linked_brokers WHERE user_id = ? ORDER BY created_at DESC""", (user_id,)).fetchall()
        conn.commit()
    if not profile:
        raise ValueError("Account not found.")
    return {"profile": dict(profile), "preferences": dict(preferences), "brokers": [dict(row) for row in brokers]}


def update_account_profile(user_id: str, *, full_name: str, country: str, timezone_name: str) -> dict[str, Any]:
    name = full_name.strip()
    if not name:
        raise ValueError("Name is required.")
    with get_db() as conn:
        row = conn.execute("SELECT id, email FROM app_users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise ValueError("Account not found.")
        conn.execute("UPDATE app_users SET full_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (name, user_id))
        conn.execute("""INSERT INTO user_profiles (user_id, full_name, username, display_name, country, timezone)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name,
            display_name = EXCLUDED.display_name, country = EXCLUDED.country,
            timezone = EXCLUDED.timezone, updated_at = CURRENT_TIMESTAMP""",
            (user_id, name, _username_from_email(row["email"] or user_id), name, country.strip(), timezone_name.strip()))
        conn.execute("UPDATE host_profiles SET display_name = ? WHERE user_id = ?", (name, user_id))
        conn.commit()
    return account_settings(user_id)["profile"]


def update_account_preferences(user_id: str, values: dict[str, Any]) -> dict[str, Any]:
    with get_db() as conn:
        conn.execute("INSERT INTO account_preferences (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING", (user_id,))
        conn.execute("""UPDATE account_preferences SET default_allocation_pct = ?, max_daily_loss = ?,
            auto_pause_drawdown_pct = ?, slippage_tolerance_pct = ?, notify_trade_executions = ?,
            notify_price_alerts = ?, notify_copy_updates = ?, notify_marketing = ?, updated_at = CURRENT_TIMESTAMP
            WHERE user_id = ?""",
            (values["default_allocation_pct"], values["max_daily_loss"], values["auto_pause_drawdown_pct"],
             values["slippage_tolerance_pct"], values["notify_trade_executions"], values["notify_price_alerts"],
             values["notify_copy_updates"], values["notify_marketing"], user_id))
        conn.commit()
    return account_settings(user_id)["preferences"]


def disconnect_broker(user_id: str, broker: str) -> bool:
    aliases = {
        "DELTA": ("DELTA_EXCHANGE", "delta"),
        "DELTA_EXCHANGE": ("DELTA_EXCHANGE", "delta"),
        "KITE": ("KITE", "kite", "ZERODHA"),
        "ZERODHA": ("KITE", "kite", "ZERODHA"),
    }
    codes = aliases.get(broker.strip().upper())
    if not codes:
        raise ValueError("This broker cannot be disconnected because it is not integrated.")
    placeholders = ", ".join("?" for _ in codes)
    with get_db() as conn:
        result = conn.execute(f"""UPDATE linked_brokers SET status = 'DISCONNECTED', credentials_blob = NULL,
            last_error = NULL WHERE user_id = ? AND broker IN ({placeholders}) AND status = 'CONNECTED'""", (user_id, *codes))
        if broker.strip().upper() in ("DELTA", "DELTA_EXCHANGE"):
            conn.execute("UPDATE host_profiles SET broker_verified = 0, verification_status = 'UNVERIFIED' WHERE user_id = ?", (user_id,))
        conn.commit()
    return result.rowcount > 0


def load_delta_credentials(user_id: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT broker, credentials_blob, base_url, api_key_hint
            FROM linked_brokers
            WHERE user_id = ? AND status = 'CONNECTED'
              AND broker IN ('DELTA_EXCHANGE', 'delta')
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (user_id,),
        ).fetchone()
    if not row:
        return None
    stored = _load_credentials_blob(row["credentials_blob"])
    if stored and stored.get("api_key") and stored.get("api_secret"):
        return {
            "broker": "delta",
            "api_key": stored["api_key"],
            "api_secret": stored["api_secret"],
            "base_url": stored.get("base_url") or row["base_url"] or settings.DELTA_BASE_URL,
        }
    return None


def load_kite_credentials(user_id: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute("""SELECT credentials_blob FROM linked_brokers
            WHERE user_id = ? AND status = 'CONNECTED' AND broker IN ('KITE', 'kite', 'ZERODHA')
            ORDER BY created_at DESC LIMIT 1""", (user_id,)).fetchone()
    stored = _load_credentials_blob(row["credentials_blob"]) if row else None
    if stored and stored.get("access_token"):
        return {"broker": "kite", "access_token": stored["access_token"]}
    return None


def mark_broker_linked(
    user_id: str,
    broker: str,
    hint: str | None = None,
    credentials: dict[str, Any] | None = None,
) -> None:
    user = get_user_by_id(user_id)
    blob = _dump_credentials(credentials) if credentials else None
    base_url = (credentials or {}).get("base_url")
    with get_db() as conn:
        if broker == "DELTA_EXCHANGE" and credentials:
            conn.execute("SELECT pg_advisory_xact_lock(719203453)")
            links = conn.execute("SELECT user_id, credentials_blob FROM linked_brokers WHERE broker IN ('DELTA_EXCHANGE', 'delta') AND status = 'CONNECTED'").fetchall()
            for link in links:
                stored = _load_credentials_blob(link["credentials_blob"]) or {}
                same_environment = stored.get("base_url") == credentials.get("base_url")
                same_key = stored.get("api_key") == credentials.get("api_key")
                account_id = credentials.get("broker_user_id")
                same_account = account_id and stored.get("broker_user_id") == account_id
                if link["user_id"] != user_id and same_environment and (same_key or same_account):
                    raise ValueError("This Delta account is already linked to another Tradehook user.")
                if link["user_id"] == user_id and (not same_environment or not same_key):
                    exposure = conn.execute("""SELECT id FROM copy_execution_events WHERE follower_user_id = ? AND execution_mode = 'LIVE'
                        AND (status IN ('SUBMITTING', 'SUBMITTED', 'UNKNOWN') OR
                        (signal_kind = 'OPEN' AND COALESCE(remaining_quantity, filled_quantity) > 0 AND closed_at IS NULL)) LIMIT 1""", (user_id,)).fetchone()
                    if exposure:
                        raise ValueError("Close live copies and reconcile outstanding orders before replacing this broker connection.")
        conn.execute(
            """
            INSERT INTO linked_brokers (id, user_id, broker, status, api_key_hint, credentials_blob, base_url)
            VALUES (?, ?, ?, 'CONNECTED', ?, ?, ?)
            ON CONFLICT (user_id, broker)
            DO UPDATE SET
                status = 'CONNECTED',
                api_key_hint = COALESCE(EXCLUDED.api_key_hint, linked_brokers.api_key_hint),
                credentials_blob = COALESCE(EXCLUDED.credentials_blob, linked_brokers.credentials_blob),
                base_url = COALESCE(EXCLUDED.base_url, linked_brokers.base_url)
            """,
            (str(uuid4()), user_id, broker, hint, blob, base_url),
        )
        if user and user["role"] == "host":
            conn.execute(
                "UPDATE host_profiles SET broker_verified = 1, verification_status = 'VERIFIED' WHERE user_id = ?",
                (user_id,),
            )
        conn.commit()


def save_broker_snapshot(user_id: str, snapshot: dict[str, Any], error: str | None = None) -> None:
    payload = json.dumps(snapshot, default=str)
    synced = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        conn.execute(
            """
            UPDATE linked_brokers
            SET last_snapshot = ?, last_synced_at = ?, last_error = ?
            WHERE user_id = ? AND status = 'CONNECTED'
            """,
            (payload, synced, error, user_id),
        )
        conn.commit()


def load_broker_snapshot(user_id: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT last_snapshot, last_synced_at, last_error
            FROM linked_brokers
            WHERE user_id = ? AND status = 'CONNECTED'
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (user_id,),
        ).fetchone()
    if not row or not row["last_snapshot"]:
        return None
    try:
        data = json.loads(row["last_snapshot"])
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    data["last_synced_at"] = row["last_synced_at"]
    data["cached"] = True
    if row["last_error"]:
        data.setdefault("errors", {})
        if isinstance(data["errors"], dict):
            data["errors"]["cached"] = row["last_error"]
    return data


def update_trading_mode(user_id: str, mode: str) -> dict[str, Any]:
    user = get_user_by_id(user_id)
    if not user or user["role"] != "subscriber":
        raise ValueError("Trading mode selection is for subscriber accounts. Hosts trade manually.")
    if mode not in ("AUTOMATED", "MANUAL", "COPY"):
        raise ValueError("Choose Automated, Manual, or Copy Trading.")
    with get_db() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(?))", ("copy:" + user_id,))
        if mode != "COPY":
            exposure = conn.execute("""SELECT id FROM copy_execution_events WHERE follower_user_id = ? AND
                (status IN ('SUBMITTING', 'SUBMITTED', 'UNKNOWN') OR
                 (signal_kind = 'OPEN' AND status IN ('PAPER_EXECUTED', 'EXECUTED', 'PARTIAL')
                  AND COALESCE(remaining_quantity, filled_quantity) > 0 AND closed_at IS NULL)) LIMIT 1""", (user_id,)).fetchone()
            if exposure:
                raise ValueError("Close copied positions and reconcile outstanding copy orders before changing mode.")
            conn.execute("""UPDATE copy_execution_events SET status = 'SKIPPED', status_reason = 'Account trading mode changed.'
                WHERE follower_user_id = ? AND status IN ('QUEUED', 'AWAITING_APPROVAL')""", (user_id,))
            conn.execute("""UPDATE follow_relationships SET copy_enabled = FALSE,
                settings_version = settings_version + 1, updated_at = CURRENT_TIMESTAMP
                WHERE follower_user_id = ?""", (user_id,))
        conn.execute("UPDATE app_users SET trading_mode = ? WHERE id = ?", (mode, user_id))
        conn.commit()
    return get_user_by_id(user_id)
