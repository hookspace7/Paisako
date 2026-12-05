"""Public trust/default regressions using in-memory data, never broker credentials.

Run with PYTHON_DOTENV_DISABLED=1. Relevant production DDL is reused; only
PostgreSQL's ADD COLUMN IF NOT EXISTS syntax is adapted for SQLite.
"""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
import sqlite3

import pytest

from app.db.schema import MIGRATIONS
from app.services import host_performance_service as performance
from app.services import social_trading_service as social


@pytest.fixture
def database(monkeypatch):
    conn = sqlite3.connect(":memory:")
    conn.row_factory = lambda cursor, row: dict(zip((column[0] for column in cursor.description), row))
    conn.execute("PRAGMA foreign_keys = ON")
    for version in (2, 3, 4, 5, 7, 10, 12, 14, 17, 19):
        conn.executescript(MIGRATIONS[version].replace("ADD COLUMN IF NOT EXISTS", "ADD COLUMN"))

    @contextmanager
    def get_db():
        try:
            yield conn
        except Exception:
            conn.rollback()
            raise

    monkeypatch.setattr(social, "get_db", get_db)
    monkeypatch.setattr(performance, "get_db", get_db)
    for user in ("real-host", "follower", "other-host"):
        conn.execute("INSERT INTO app_users (id, role) VALUES (?, ?)", (user, "host" if "host" in user else "subscriber"))
    conn.execute("UPDATE app_users SET trading_mode = 'COPY'")
    conn.execute("""INSERT INTO host_profiles
        (id, user_id, username, display_name, trading_style, markets_traded, risk_level,
         broker_verified, verification_status, host_status, followers, track_record_start)
        VALUES ('real-profile', 'real-host', 'real', 'Real Host', 'Futures', '["CRYPTO"]',
                'MEDIUM', 1, 'VERIFIED', 'ACTIVE', 999, '2000-01-01')""")
    conn.commit()
    yield conn
    conn.close()


def wallet(amount=100, *, when=None, identity="cashflow"):
    return {"uuid": identity, "transaction_type": "cashflow", "amount": amount,
            "asset_symbol": "USD", "created_at": (when or datetime.now(timezone.utc)).isoformat(),
            "meta_data": {"fill_uuid": identity, "product_symbol": "BTCUSD"}}


def sync(*, transactions=None, observed_at=None, equity=1000):
    return performance.sync_host_performance(
        "real-host", trades=[], positions={"net": [{"unrealized_pnl": 12, "realized_pnl": 999}]},
        margins={"delta": {"net": equity, "available": {"cash": equity - 100}, "currency": "USD"}},
        wallet_transactions=[wallet()] if transactions is None else transactions,
        observed_at=observed_at,
    )


def test_seed_hosts_are_demonstrations_and_legacy_verified_rows_are_excluded(database):
    social.seed_social_trading_data()
    assert all(host.performance["source"] == "DEMO" for host in social.SEED_HOSTS)
    for host in social.SEED_HOSTS:
        row = database.execute("SELECT * FROM host_profiles WHERE user_id = ?", (host.user_id,)).fetchone()
        assert row["verification_status"] == "DEMO"
        assert row["broker_verified"] == 0
        database.execute("UPDATE host_profiles SET verification_status = 'VERIFIED', broker_verified = 1 WHERE user_id = ?", (host.user_id,))
        assert social.get_trader(host.username) is None
    assert [trader["username"] for trader in social.list_traders()] == ["real"]
    social.seed_social_trading_data()
    assert database.execute("SELECT verification_status FROM host_profiles WHERE username = 'nish'").fetchone()["verification_status"] == "DEMO"


def test_public_reads_do_not_seed_or_backfill_and_missing_metrics_are_null(database, monkeypatch):
    monkeypatch.setattr(social, "seed_social_trading_data", lambda: pytest.fail("Public read mutated seed data"))
    trader = social.get_trader("real")
    assert trader["score"] is None
    assert trader["followers"] == 0
    assert trader["brokerVerified"] is False
    assert trader["trackRecordStart"] is None
    assert trader["performance"]["source"] == "UNAVAILABLE"
    assert trader["performance"]["totalTrades"] is None
    assert trader["performance"]["return30d"] is None
    assert trader["performance"]["daily"] == []


def test_projects_broker_window_and_ignores_marketing_snapshots(database):
    database.execute("""INSERT INTO host_performance_snapshots
        (id, host_profile_id, source, return_30d, total_realized_pnl)
        VALUES ('fake', 'real-profile', 'VERIFIED_LIVE', 900, 999999)""")
    now = datetime.now(timezone.utc)
    sync(transactions=[wallet(100, when=now, identity="win"), wallet(-40, when=now, identity="loss"),
                       wallet(0, when=now, identity="flat")])
    trader = social.get_trader("real")
    p = trader["performance"]
    assert trader["brokerVerified"] is True
    assert p["totalRealizedPnl"] == 60
    assert p["totalTrades"] == 3
    assert p["winRate"] == pytest.approx(100 / 3)
    assert p["averageWinner"] == 100
    assert p["averageLoser"] == -40
    assert p["profitFactor"] == 2.5
    assert p["currency"] == "USD"
    assert p["daily"][-1]["equity"] == 1000
    for key in ("return7d", "return30d", "return90d", "return6m", "return1y", "returnAllTime", "maxDrawdown", "riskAdjustedReturn", "consistencyScore"):
        assert p[key] is None
    assert p["dataQuality"]["coverage"] == "BOUNDED_WINDOW"
    assert p["dataQuality"]["historyComplete"] is False
    assert trader["trackRecordStart"] != "2000-01-01"


@pytest.mark.parametrize("change, expected", [
    ({"last_synced_at": (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()}, "STALE"),
    ({"last_synced_at": "invalid"}, "UNAVAILABLE"),
    ({"last_synced_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()}, "UNAVAILABLE"),
    ({"source": "PAPER"}, "UNAVAILABLE"),
    ({"broker": "OTHER"}, "UNAVAILABLE"),
])
def test_verification_requires_fresh_supported_observation(database, change, expected):
    sync()
    key, value = next(iter(change.items()))
    database.execute(f"UPDATE host_performance_summary SET {key} = ?", (value,))
    trader = social.get_trader("real")
    assert trader["brokerVerified"] is False
    assert trader["verificationStatus"] == "UNVERIFIED"
    assert trader["performance"]["dataQuality"]["freshness"] == expected
    if expected == "UNAVAILABLE":
        assert trader["performance"]["totalRealizedPnl"] is None


def test_unverified_profile_cannot_gain_badge_from_summary_alone(database):
    sync()
    database.execute("UPDATE host_profiles SET broker_verified = 0, verification_status = 'UNVERIFIED'")
    assert social.get_trader("real")["brokerVerified"] is False


def test_historical_replay_preserves_equity_balance_and_unrealized(database):
    yesterday = datetime.now(timezone.utc) - timedelta(days=1)
    transaction = wallet(20, when=yesterday)
    sync(transactions=[transaction], observed_at=yesterday, equity=700)
    sync(transactions=[transaction], equity=900)
    row = database.execute("SELECT * FROM host_performance_daily WHERE snapshot_date = ?", (yesterday.date().isoformat(),)).fetchone()
    assert row["equity"] == 700
    assert row["available_balance"] == 600
    assert row["unrealized_pnl"] == 12
    assert row["net_pnl"] == 20
    assert social.get_trader("real")["performance"]["maxDrawdown"] is None


def test_truncated_new_window_is_not_presented_as_lifetime_performance(database):
    old = datetime.now(timezone.utc) - timedelta(days=20)
    sync(transactions=[wallet(1000, when=old, identity="old")])
    sync(transactions=[wallet(-5, identity="recent")])
    p = social.get_trader("real")["performance"]
    assert p["totalRealizedPnl"] == -5
    assert p["totalTrades"] == 1
    assert p["dataQuality"]["historyComplete"] is False
    assert p["returnAllTime"] is None
    assert len(p["daily"]) == 2


def test_empty_wallet_does_not_invent_closed_performance_from_positions(database):
    sync(transactions=[])
    p = social.get_trader("real")["performance"]
    assert p["totalRealizedPnl"] is None
    assert p["winRate"] is None
    assert p["dataQuality"]["coverage"] == "UNAVAILABLE"
    assert performance.host_performance_overview("real-host")["summary"]["totalPnl"] == 12


def test_snapshot_backfill_keeps_original_timestamp_and_equity_date(database):
    old = datetime.now(timezone.utc) - timedelta(days=4)
    database.execute("""INSERT INTO host_broker_snapshots
        (id, host_user_id, state_hash, trades_payload, positions_payload, margins_payload, wallet_transactions_payload, created_at)
        VALUES ('snapshot', 'real-host', 'state', '[]', '{}', ?, ?, ?)""",
        (json.dumps({"delta": {"net": 1000, "currency": "USD"}}), json.dumps([wallet(5, when=old)]), old.isoformat()))
    overview = performance.host_performance_overview("real-host")
    assert overview["dataQuality"]["freshness"] == "STALE"
    assert overview["dataQuality"]["lastSyncedAt"] == old.isoformat()
    assert overview["chart"][0]["date"] == old.date().isoformat()
    assert social.get_trader("real")["brokerVerified"] is False


def relation(database):
    return database.execute("SELECT * FROM follow_relationships WHERE host_user_id = 'real-host'").fetchone()


def test_new_follow_defaults_auto_paper_and_active_follow_preserves_consent(database):
    social.follow_trader("real", "follower")
    assert relation(database)["copy_mode"] == "AUTO"
    assert relation(database)["execution_mode"] == "PAPER"
    assert social.get_trader("real")["followers"] == 1
    database.execute("UPDATE follow_relationships SET copy_mode = 'MANUAL', execution_mode = 'LIVE', copy_enabled = FALSE")
    before = relation(database)
    social.follow_trader("real", "follower")
    assert relation(database) == before


def test_reactivation_uses_auto_paper_and_preserves_disabled(database):
    social.follow_trader("real", "follower")
    database.execute("UPDATE follow_relationships SET status = 'UNFOLLOWED', copy_mode = 'MANUAL', execution_mode = 'LIVE', copy_enabled = FALSE")
    before = relation(database)["settings_version"]
    social.follow_trader("real", "follower")
    row = relation(database)
    assert row["status"] == "ACTIVE"
    assert row["copy_mode"] == "AUTO"
    assert row["execution_mode"] == "PAPER"
    assert not row["copy_enabled"]
    assert row["settings_version"] == before + 1


def test_paper_start_defaults_auto_and_preserves_disabled_on_restart(database):
    social.start_paper_copy("follower", "real", 10000, 1, 3)
    assert relation(database)["copy_mode"] == "AUTO"
    assert relation(database)["execution_mode"] == "PAPER"
    assert relation(database)["copy_enabled"]
    database.execute("UPDATE follow_relationships SET copy_enabled = FALSE, execution_mode = 'LIVE', copy_mode = 'MANUAL'")
    social.start_paper_copy("follower", "real", 20000, 2, 4)
    row = relation(database)
    assert row["copy_mode"] == "AUTO"
    assert row["execution_mode"] == "PAPER"
    assert not row["copy_enabled"]
    sessions = database.execute("SELECT * FROM paper_portfolios WHERE status = 'ACTIVE'").fetchall()
    assert len(sessions) == 1
    assert sessions[0]["virtual_capital"] == 20000


def test_filters_are_exact_and_missing_rank_metrics_sort_deterministically(database):
    assert social.list_traders(market="CRY") == []
    assert len(social.list_traders(market="crypto", risk="medium")) == 1
    assert social.list_traders(risk="low") == []
    for sort in ("BEST_30_DAYS", "LOWEST_DRAWDOWN", "BEST_12_MONTHS", "TOP_RATED", "LONGEST_TRACK_RECORD"):
        assert social.list_traders(sort=sort)[0]["username"] == "real"


@pytest.mark.parametrize("change", [{"amount": "invalid"}, {"amount": float("nan")},
                                     {"created_at": "invalid"}, {"asset_symbol": "INR"}])
def test_invalid_wallet_refresh_preserves_last_good_summary(database, change):
    sync()
    before = database.execute("SELECT * FROM host_performance_summary").fetchone()
    with pytest.raises(ValueError):
        sync(transactions=[{**wallet(), **change}])
    assert database.execute("SELECT * FROM host_performance_summary").fetchone() == before


def test_missing_equity_cannot_replace_a_real_observation_with_zero(database):
    sync()
    with pytest.raises(ValueError):
        performance.sync_host_performance("real-host", trades=[], positions={}, margins={}, wallet_transactions=[])
    assert database.execute("SELECT equity FROM host_performance_summary").fetchone()["equity"] == 1000


def test_duplicate_wallet_rows_do_not_double_count_and_unmatched_fees_are_not_assigned(database):
    outcome = wallet(100)
    outcome["meta_data"] = {}
    fee = {**wallet(-2, identity="fee"), "transaction_type": "commission", "meta_data": {}}
    sync(transactions=[outcome, outcome, fee])
    summary = database.execute("SELECT * FROM host_performance_summary").fetchone()
    assert summary["total_trades"] == 1
    assert summary["realized_pnl"] == 100
    assert summary["gross_profit"] == 100
    assert summary["fees"] == 2
