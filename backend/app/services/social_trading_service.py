"""Public host discovery with explicitly bounded broker performance."""
from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

from app.db.database import get_db
from app.services.host_performance_service import public_host_performance

DEMO_FOLLOWER_ID = "demo-follower"


@dataclass(frozen=True)
class SeedHost:
    user_id: str
    profile_id: str
    username: str
    display_name: str
    bio: str
    trading_experience: str
    trading_style: str
    markets: list[str]
    risk_level: str
    track_record_start: str
    followers: int
    performance: dict[str, Any]
    score: dict[str, float]


SEED_HOSTS: list[SeedHost] = [
    SeedHost(
        user_id="host-nish",
        profile_id="host-profile-nish",
        username="nish",
        display_name="Nish Arora",
        bio="Delta futures trader focused on liquid BTC and ETH setups with defined invalidation.",
        trading_experience="7 years",
        trading_style="Intraday futures",
        markets=["CRYPTO", "FUTURES", "INTRADAY"],
        risk_level="MEDIUM",
        track_record_start="2024-03-01",
        followers=1842,
        performance={
            "source": "DEMO",
            "return_7d": 2.8,
            "return_30d": 11.6,
            "return_90d": 28.4,
            "return_6m": 41.2,
            "return_1y": 78.5,
            "return_all_time": 96.4,
            "total_trades": 412,
            "winning_trades": 251,
            "losing_trades": 161,
            "win_rate": 60.9,
            "average_winner": 1.34,
            "average_loser": -0.78,
            "profit_factor": 1.82,
            "max_drawdown": 8.7,
            "current_drawdown": 2.1,
            "average_duration": "3h 20m",
            "average_risk": 1.1,
            "best_trade": 8.9,
            "worst_trade": -3.4,
            "total_realized_pnl": 1842500,
            "risk_adjusted_return": 2.36,
            "consistency_score": 82,
            "track_record_length": "18 months",
        },
        score={
            "score": 87,
            "risk_adjusted_component": 26.1,
            "drawdown_component": 16.8,
            "consistency_component": 12.3,
            "profit_factor_component": 8.2,
            "track_record_component": 8.4,
            "trade_frequency_component": 4.3,
            "copyability_component": 4.1,
            "risk_discipline_component": 4.8,
        },
    ),
    SeedHost(
        user_id="host-ira",
        profile_id="host-profile-ira",
        username="ira",
        display_name="Ira Mehta",
        bio="Swing trader with lower turnover and strict max drawdown discipline.",
        trading_experience="9 years",
        trading_style="Swing futures",
        markets=["CRYPTO", "FUTURES", "SWING"],
        risk_level="LOW",
        track_record_start="2023-08-15",
        followers=1264,
        performance={
            "source": "DEMO",
            "return_7d": 1.2,
            "return_30d": 5.7,
            "return_90d": 16.9,
            "return_6m": 29.4,
            "return_1y": 52.8,
            "return_all_time": 71.3,
            "total_trades": 188,
            "winning_trades": 119,
            "losing_trades": 69,
            "win_rate": 63.3,
            "average_winner": 1.12,
            "average_loser": -0.58,
            "profit_factor": 2.07,
            "max_drawdown": 5.4,
            "current_drawdown": 1.4,
            "average_duration": "1d 8h",
            "average_risk": 0.7,
            "best_trade": 6.1,
            "worst_trade": -2.2,
            "total_realized_pnl": 983000,
            "risk_adjusted_return": 2.61,
            "consistency_score": 88,
            "track_record_length": "25 months",
        },
        score={
            "score": 91,
            "risk_adjusted_component": 27.2,
            "drawdown_component": 18.6,
            "consistency_component": 13.2,
            "profit_factor_component": 9.1,
            "track_record_component": 9.3,
            "trade_frequency_component": 3.2,
            "copyability_component": 4.5,
            "risk_discipline_component": 5.0,
        },
    ),
    SeedHost(
        user_id="host-kabir",
        profile_id="host-profile-kabir",
        username="kabir",
        display_name="Kabir Sethi",
        bio="High-conviction BTC breakout trader. Strong returns with clearly higher volatility.",
        trading_experience="5 years",
        trading_style="Breakout intraday",
        markets=["CRYPTO", "FUTURES", "INTRADAY"],
        risk_level="HIGH",
        track_record_start="2024-09-01",
        followers=893,
        performance={
            "source": "DEMO",
            "return_7d": 4.4,
            "return_30d": 18.8,
            "return_90d": 39.6,
            "return_6m": 63.1,
            "return_1y": 0,
            "return_all_time": 64.8,
            "total_trades": 536,
            "winning_trades": 298,
            "losing_trades": 238,
            "win_rate": 55.6,
            "average_winner": 1.78,
            "average_loser": -1.09,
            "profit_factor": 1.63,
            "max_drawdown": 15.6,
            "current_drawdown": 4.9,
            "average_duration": "1h 10m",
            "average_risk": 1.8,
            "best_trade": 12.6,
            "worst_trade": -5.8,
            "total_realized_pnl": 1348000,
            "risk_adjusted_return": 1.74,
            "consistency_score": 69,
            "track_record_length": "12 months",
        },
        score={
            "score": 74,
            "risk_adjusted_component": 20.4,
            "drawdown_component": 10.8,
            "consistency_component": 10.4,
            "profit_factor_component": 7.2,
            "track_record_component": 6.0,
            "trade_frequency_component": 4.8,
            "copyability_component": 3.4,
            "risk_discipline_component": 3.7,
        },
    ),
]


def seed_social_trading_data() -> None:
    """Seed discovery data once."""
    with get_db() as conn:
        conn.execute(
            """
            INSERT OR IGNORE INTO app_users (id, email, interest, role)
            VALUES (?, ?, ?, ?)
            """,
            (DEMO_FOLLOWER_ID, "demo-follower@example.local", "FOLLOW_TRADERS", "subscriber"),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO user_profiles
            (user_id, full_name, username, display_name, country, timezone)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (DEMO_FOLLOWER_ID, "Demo Follower", "demo-follower", "Demo Follower", "IN", "Asia/Kolkata"),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO brokers (id, code, display_name, status)
            VALUES (?, ?, ?, ?)
            """,
            ("broker-delta", "DELTA_EXCHANGE", "Delta Exchange", "AVAILABLE"),
        )

        for host in SEED_HOSTS:
            conn.execute(
                """
                INSERT OR IGNORE INTO app_users (id, email, interest, role)
                VALUES (?, ?, ?, ?)
                """,
                (host.user_id, f"{host.username}@example.local", "BECOME_A_HOST", "host"),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO user_profiles
                (user_id, full_name, username, display_name, country, timezone)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (host.user_id, host.display_name, host.username, host.display_name, "IN", "Asia/Kolkata"),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO host_profiles
                (id, user_id, username, display_name, bio, trading_experience, trading_style,
                 markets_traded, risk_level, broker_verified, track_record_start,
                 host_status, verification_status, followers)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    host.profile_id,
                    host.user_id,
                    host.username,
                    host.display_name,
                    host.bio,
                    host.trading_experience,
                    host.trading_style,
                    json.dumps(host.markets),
                    host.risk_level,
                    0,
                    host.track_record_start,
                    "ACTIVE",
                    "DEMO",
                    host.followers,
                ),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO host_performance_snapshots
                (id, host_profile_id, source, return_7d, return_30d, return_90d,
                 return_6m, return_1y, return_all_time, total_trades, winning_trades,
                 losing_trades, win_rate, average_winner, average_loser, profit_factor,
                 max_drawdown, current_drawdown, average_duration, average_risk,
                 best_trade, worst_trade, total_realized_pnl, risk_adjusted_return,
                 consistency_score, track_record_length)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (f"perf-{host.username}", host.profile_id, *host.performance.values()),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO trader_score_snapshots
                (id, host_profile_id, score, risk_adjusted_component, drawdown_component,
                 consistency_component, profit_factor_component, track_record_component,
                 trade_frequency_component, copyability_component, risk_discipline_component)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (f"score-{host.username}", host.profile_id, *host.score.values()),
            )
            # Repair previously seeded verification labels without touching real hosts.
            conn.execute(
                "UPDATE host_profiles SET broker_verified = 0, verification_status = 'DEMO' WHERE user_id = ?",
                (host.user_id,),
            )
            conn.execute(
                "UPDATE host_performance_snapshots SET source = 'DEMO' WHERE host_profile_id = ?",
                (host.profile_id,),
            )
        conn.commit()


def _row_to_trader(row: Any, summary: dict[str, Any], daily: list[dict[str, Any]]) -> dict[str, Any]:
    performance = public_host_performance(summary, daily)
    verified = bool(row["broker_verified"]) and row["verification_status"] == "VERIFIED"
    verified = verified and performance["dataQuality"]["freshness"] == "FRESH"
    return {
        "id": row["id"],
        "userId": row["user_id"],
        "username": row["username"],
        "displayName": row["display_name"],
        "bio": row["bio"],
        "tradingExperience": row["trading_experience"],
        "tradingStyle": row["trading_style"],
        "markets": json.loads(row["markets_traded"] or "[]"),
        "riskLevel": row["risk_level"],
        "brokerVerified": verified,
        "trackRecordStart": performance["dataQuality"]["historyStart"],
        "hostStatus": row["host_status"],
        "verificationStatus": "BROKER_VERIFIED" if verified else "UNVERIFIED",
        "followers": row["active_followers"],
        "score": None,
        "performance": performance,
    }


def list_traders(*, risk: str | None = None, market: str | None = None, sort: str = "TOP_RATED") -> list[dict[str, Any]]:
    # Exclude legacy fixtures even before their stored DEMO labels are repaired.
    demo_ids = [host.user_id for host in SEED_HOSTS]
    placeholders = ", ".join("?" for _ in demo_ids)
    query = f"""
        SELECT hp.*, (
            SELECT COUNT(*) FROM follow_relationships fr
            WHERE fr.host_user_id = hp.user_id AND fr.status = 'ACTIVE'
              AND fr.follower_user_id <> ?
        ) AS active_followers
        FROM host_profiles hp
        WHERE hp.host_status = 'ACTIVE' AND hp.verification_status <> 'DEMO'
          AND hp.user_id NOT IN ({placeholders})
    """
    params: list[Any] = [DEMO_FOLLOWER_ID, *demo_ids]
    if risk:
        query += " AND hp.risk_level = ?"
        params.append(risk.upper())
    query += " ORDER BY hp.username, hp.id"

    with get_db() as conn:
        rows = conn.execute(query, params).fetchall()
        summaries = {
            row["host_user_id"]: dict(row) for row in conn.execute(
                """SELECT s.* FROM host_performance_summary s
                   JOIN host_profiles hp ON hp.user_id = s.host_user_id
                   WHERE hp.host_status = 'ACTIVE'"""
            ).fetchall()
        }
        daily_by_host: dict[str, list[dict[str, Any]]] = {}
        for row in conn.execute(
            """SELECT d.* FROM host_performance_daily d
               JOIN host_profiles hp ON hp.user_id = d.host_user_id
               WHERE hp.host_status = 'ACTIVE' ORDER BY d.snapshot_date"""
        ).fetchall():
            daily_by_host.setdefault(row["host_user_id"], []).append(dict(row))

    traders = [
        _row_to_trader(row, summaries.get(row["user_id"], {}), daily_by_host.get(row["user_id"], []))
        for row in rows
    ]
    if market:
        traders = [trader for trader in traders if market.upper() in trader["markets"]]
    key = {
        "BEST_RISK_ADJUSTED_RETURN": "riskAdjustedReturn",
        "LOWEST_DRAWDOWN": "maxDrawdown",
        "BEST_30_DAYS": "return30d",
        "BEST_12_MONTHS": "return1y",
    }.get(sort.upper())
    if key:
        ascending = sort.upper() == "LOWEST_DRAWDOWN"
        traders.sort(key=lambda trader: (
            trader["performance"][key] is None,
            (trader["performance"][key] or 0) * (1 if ascending else -1),
        ))
    elif sort.upper() == "MOST_FOLLOWED":
        traders.sort(key=lambda trader: -trader["followers"])
    # Unavailable scores/track-record completeness cannot provide a ranking.
    return traders


def get_trader(username: str) -> dict[str, Any] | None:
    traders = list_traders()
    return next((trader for trader in traders if trader["username"] == username), None)


def follow_trader(username: str, follower_user_id: str) -> dict[str, Any]:
    with get_db() as conn:
        mode = conn.execute("SELECT trading_mode FROM app_users WHERE id = ?", (follower_user_id,)).fetchone()
        if not mode or mode["trading_mode"] != "COPY":
            raise ValueError("Select Copy Trading in Account Settings first.")
    trader = get_trader(username)
    if not trader:
        raise ValueError("Trader not found")
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO follow_relationships (id, follower_user_id, host_user_id, status, copy_mode, execution_mode, match_host_quantity)
            VALUES (?, ?, ?, 'ACTIVE', 'AUTO', 'PAPER', TRUE)
            ON CONFLICT (follower_user_id, host_user_id)
            DO UPDATE SET status = 'ACTIVE', copy_mode = 'AUTO', execution_mode = 'PAPER',
                settings_version = follow_relationships.settings_version + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE follow_relationships.status <> 'ACTIVE'
            """,
            (str(uuid4()), follower_user_id, trader["userId"]),
        )
        conn.execute(
            """
            UPDATE host_profiles
            SET followers = (
              SELECT COUNT(*) FROM follow_relationships
              WHERE host_user_id = ? AND status = 'ACTIVE'
            )
            WHERE user_id = ?
            """,
            (trader["userId"], trader["userId"]),
        )
        conn.commit()
    return {"status": "ACTIVE", "trader": get_trader(username)}


def _require_settled_copies(conn, user_id, host_id):
    row = conn.execute("""SELECT id FROM copy_execution_events WHERE follower_user_id = ? AND host_user_id = ?
        AND (status IN ('SUBMITTING', 'SUBMITTED', 'UNKNOWN') OR
             (status IN ('PAPER_EXECUTED', 'EXECUTED', 'PARTIAL') AND closed_at IS NULL)) LIMIT 1""",
        (user_id, host_id)).fetchone()
    if row:
        raise ValueError("Close existing copies and reconcile outstanding orders before unfollowing or restarting paper trading.")


def unfollow_trader(username: str, follower_user_id: str) -> dict[str, Any]:
    trader = get_trader(username)
    if not trader:
        raise ValueError("Trader not found")
    with get_db() as conn:
        _require_settled_copies(conn, follower_user_id, trader["userId"])
        conn.execute(
            """
            UPDATE follow_relationships
            SET status = 'UNFOLLOWED', updated_at = CURRENT_TIMESTAMP
            WHERE follower_user_id = ? AND host_user_id = ?
            """,
            (follower_user_id, trader["userId"]),
        )
        conn.execute(
            """UPDATE copy_execution_events SET status = 'SKIPPED', status_reason = 'Host unfollowed.'
            WHERE follower_user_id = ? AND host_user_id = ? AND status IN ('AWAITING_APPROVAL', 'QUEUED')""",
            (follower_user_id, trader["userId"]),
        )
        conn.commit()
    return {"status": "UNFOLLOWED", "trader": trader}


def list_following(follower_user_id: str) -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT hp.username
            FROM follow_relationships fr
            JOIN host_profiles hp ON hp.user_id = fr.host_user_id
            WHERE fr.follower_user_id = ? AND fr.status = 'ACTIVE'
            ORDER BY fr.created_at DESC
            """,
            (follower_user_id,),
        ).fetchall()
    return [trader for row in rows if (trader := get_trader(row["username"]))]


def start_paper_copy(follower_user_id: str, username: str, capital: float, risk: float, leverage: float) -> dict[str, Any]:
    with get_db() as conn:
        mode = conn.execute("SELECT trading_mode FROM app_users WHERE id = ?", (follower_user_id,)).fetchone()
        if not mode or mode["trading_mode"] != "COPY":
            raise ValueError("Select Copy Trading in Account Settings first.")
    trader = get_trader(username)
    if not trader:
        raise ValueError("Trader not found")
    with get_db() as conn:
        _require_settled_copies(conn, follower_user_id, trader["userId"])
        # Select simulation without clearing an existing disabled-copy setting.
        conn.execute(
            """INSERT INTO follow_relationships (id, follower_user_id, host_user_id, status, copy_mode, execution_mode, match_host_quantity)
            VALUES (?, ?, ?, 'ACTIVE', 'AUTO', 'PAPER', TRUE)
            ON CONFLICT (follower_user_id, host_user_id) DO UPDATE SET
                status = 'ACTIVE', copy_mode = 'AUTO', execution_mode = 'PAPER',
                settings_version = follow_relationships.settings_version + 1,
                updated_at = CURRENT_TIMESTAMP""",
            (str(uuid4()), follower_user_id, trader["userId"]),
        )
        conn.execute(
            """UPDATE copy_execution_events SET status = 'SKIPPED',
            status_reason = 'Paper session started; new fills use paper settings.'
            WHERE follower_user_id = ? AND host_user_id = ? AND status IN ('AWAITING_APPROVAL', 'QUEUED')""",
            (follower_user_id, trader["userId"]),
        )
        conn.execute(
            """UPDATE host_profiles SET followers = (
                SELECT COUNT(*) FROM follow_relationships WHERE host_user_id = ? AND status = 'ACTIVE'
            ) WHERE user_id = ?""", (trader["userId"], trader["userId"]),
        )
        conn.execute(
            """
            UPDATE paper_portfolios SET status = 'STOPPED', updated_at = CURRENT_TIMESTAMP
            WHERE follower_user_id = ? AND host_profile_id = ? AND status = 'ACTIVE'
            """,
            (follower_user_id, trader["id"]),
        )
        conn.execute(
            """
            INSERT INTO paper_portfolios
            (id, follower_user_id, host_profile_id, virtual_capital, current_value, risk_per_trade, max_leverage, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
            """,
            (str(uuid4()), follower_user_id, trader["id"], capital, capital, risk, leverage),
        )
        conn.commit()
    return {"status": "ACTIVE", "trader": trader, "capital": capital, "risk": risk, "leverage": leverage}


def active_paper_copy(follower_user_id: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT pp.*, hp.username, hp.display_name
            FROM paper_portfolios pp
            JOIN host_profiles hp ON hp.id = pp.host_profile_id
            WHERE pp.follower_user_id = ? AND pp.status = 'ACTIVE'
            ORDER BY pp.created_at DESC
            LIMIT 1
            """,
            (follower_user_id,),
        ).fetchone()
    if not row:
        return None
    return dict(row)


def list_host_subscribers(host_user_id: str) -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT COALESCE(p.display_name, u.email, fr.follower_user_id) AS display_name,
                   u.email, fr.created_at, fr.follower_user_id
            FROM follow_relationships fr
            LEFT JOIN app_users u ON u.id = fr.follower_user_id
            LEFT JOIN user_profiles p ON p.user_id = fr.follower_user_id
            WHERE fr.host_user_id = ? AND fr.status = 'ACTIVE'
            ORDER BY fr.created_at DESC
            """,
            (host_user_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def broker_catalog(linked_codes: list[str] | None = None) -> list[dict[str, Any]]:
    linked = {str(code).upper() for code in (linked_codes or [])}
    if "DELTA" in linked:
        linked.add("DELTA_EXCHANGE")
    return [
        {
            "code": "DELTA_EXCHANGE",
            "displayName": "Delta Exchange",
            "status": "CONNECTED" if "DELTA_EXCHANGE" in linked else "AVAILABLE",
            "firstIntegration": True,
            "capabilities": ["testConnection", "balances", "positions", "orders", "tradeHistory", "placeOrder"],
        },
        {
            "code": "BYBIT",
            "displayName": "Bybit",
            "status": "PLANNED",
            "firstIntegration": False,
            "capabilities": [],
        },
        {
            "code": "BINANCE",
            "displayName": "Binance",
            "status": "PLANNED",
            "firstIntegration": False,
            "capabilities": [],
        },
        {
            "code": "ZERODHA",
            "displayName": "Zerodha",
            "status": "CONNECTED" if "KITE" in linked or "ZERODHA" in linked else "EXISTING_LEGACY",
            "firstIntegration": False,
            "capabilities": ["profile", "margins", "positions", "orders"],
        },
        {"code": "UPSTOX", "displayName": "Upstox", "status": "PLANNED", "firstIntegration": False, "capabilities": []},
        {"code": "ANGEL_ONE", "displayName": "Angel One", "status": "PLANNED", "firstIntegration": False, "capabilities": []},
        {"code": "DHAN", "displayName": "Dhan", "status": "PLANNED", "firstIntegration": False, "capabilities": []},
        {"code": "FYERS", "displayName": "FYERS", "status": "PLANNED", "firstIntegration": False, "capabilities": []},
        {"code": "INTERACTIVE_BROKERS", "displayName": "Interactive Brokers", "status": "PLANNED", "firstIntegration": False, "capabilities": []},
        {"code": "EXNESS", "displayName": "Exness", "status": "PLANNED", "firstIntegration": False, "capabilities": []},
        {"code": "METATRADER_5", "displayName": "MetaTrader 5", "status": "PLANNED", "firstIntegration": False, "capabilities": []},
    ]
