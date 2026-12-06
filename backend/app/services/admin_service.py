"""Admin accounts and new-user approval."""
from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

from app.config import settings
from app.db.database import get_db
from app.services.user_service import TRADING_EXPERIENCE, hash_password, verify_password

logger = logging.getLogger(__name__)

APPROVAL_STATUSES = ("PENDING", "APPROVED", "REJECTED")


def seed_admin() -> None:
    """Create the configured admin account if it does not exist yet."""
    if not settings.ADMIN_PASSWORD:
        return
    with get_db() as conn:
        exists = conn.execute("SELECT id FROM admin_users WHERE username = ?", (settings.ADMIN_USERNAME,)).fetchone()
        if exists:
            return
        conn.execute(
            "INSERT INTO admin_users (id, username, password_hash) VALUES (?, ?, ?)",
            (str(uuid4()), settings.ADMIN_USERNAME, hash_password(settings.ADMIN_PASSWORD)),
        )
        conn.commit()
    logger.info("Admin account '%s' created", settings.ADMIN_USERNAME)


def authenticate_admin(username: str, password: str) -> dict[str, Any]:
    name = username.strip().lower()
    with get_db() as conn:
        row = conn.execute("SELECT id, username, password_hash FROM admin_users WHERE username = ?", (name,)).fetchone()
        if not row or not verify_password(password, row["password_hash"]):
            raise ValueError("Invalid admin email or password.")
        conn.execute("UPDATE admin_users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?", (row["id"],))
        conn.commit()
    return {"admin_id": row["id"], "username": row["username"]}


def is_admin_username(username: str) -> bool:
    with get_db() as conn:
        return conn.execute("SELECT 1 FROM admin_users WHERE username = ?", (username.strip().lower(),)).fetchone() is not None


def get_admin(admin_id: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute("SELECT id, username FROM admin_users WHERE id = ?", (admin_id,)).fetchone()
    return {"admin_id": row["id"], "username": row["username"]} if row else None


def approval_counts() -> dict[str, int]:
    with get_db() as conn:
        rows = conn.execute("SELECT approval_status, COUNT(*) AS n FROM app_users GROUP BY approval_status").fetchall()
    counts = {status: 0 for status in APPROVAL_STATUSES}
    counts.update({row["approval_status"]: int(row["n"]) for row in rows})
    return counts


def list_users(status: str) -> list[dict[str, Any]]:
    status = status.upper()
    if status not in APPROVAL_STATUSES:
        raise ValueError("Unknown approval status.")
    order = "u.created_at ASC" if status == "PENDING" else "u.reviewed_at DESC NULLS LAST, u.created_at DESC"
    with get_db() as conn:
        rows = conn.execute(
            f"""
            SELECT u.id, u.email, u.mobile_number, u.role, u.trading_experience, u.approval_status,
                   u.created_at, u.reviewed_at, u.reviewed_by, u.review_note,
                   COALESCE(p.full_name, u.full_name, u.email) AS full_name, p.country
            FROM app_users u
            LEFT JOIN user_profiles p ON p.user_id = u.id
            WHERE u.approval_status = ?
            ORDER BY {order}
            LIMIT 500
            """,
            (status,),
        ).fetchall()
    return [
        {
            "user_id": row["id"],
            "full_name": row["full_name"],
            "email": row["email"],
            "mobile_number": row["mobile_number"],
            "country": row["country"],
            "role": row["role"],
            "trading_experience": TRADING_EXPERIENCE.get(row["trading_experience"] or ""),
            "status": row["approval_status"],
            "created_at": str(row["created_at"]) if row["created_at"] else None,
            "reviewed_at": str(row["reviewed_at"]) if row["reviewed_at"] else None,
            "reviewed_by": row["reviewed_by"],
            "review_note": row["review_note"],
        }
        for row in rows
    ]


def review_user(user_id: str, *, decision: str, admin_username: str, note: str | None = None) -> None:
    decision = decision.upper()
    if decision not in ("APPROVED", "REJECTED"):
        raise ValueError("Choose approve or reject.")
    with get_db() as conn:
        result = conn.execute(
            """
            UPDATE app_users SET approval_status = ?, reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ?,
                review_note = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (decision, admin_username, (note or "").strip()[:500] or None, user_id),
        )
        conn.commit()
    if result.rowcount == 0:
        raise LookupError("Account not found.")
