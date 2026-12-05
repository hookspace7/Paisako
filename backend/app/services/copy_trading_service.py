"""Intermediary copy-trading pipeline.

The app records trades detected from a Host broker account and prepares matching
copy orders for active subscribers. Actual follower execution requires each
subscriber to have a connected broker account/session.
"""
from __future__ import annotations

import json
import hashlib
from typing import Any
from uuid import uuid4

from app.db.database import get_db
from app.services.social_trading_service import DEMO_FOLLOWER_ID, seed_social_trading_data

DEFAULT_HOST_USER_ID = "host-env-delta"


def _ensure_env_host() -> None:
    seed_social_trading_data()
    with get_db() as conn:
        conn.execute(
            """
            INSERT OR IGNORE INTO app_users (id, email, interest, role)
            VALUES (?, ?, ?, ?)
            """,
            (DEFAULT_HOST_USER_ID, "env-delta-host@example.local", "BECOME_A_HOST", "host"),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO host_profiles
            (id, user_id, username, display_name, bio, trading_experience, trading_style,
             markets_traded, risk_level, broker_verified, track_record_start,
             host_status, verification_status, followers)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, date('now'), ?, ?, ?)
            """,
            (
                "host-profile-env-delta",
                DEFAULT_HOST_USER_ID,
                "env-delta-host",
                "Delta Host",
                "Live Delta account connected from backend environment credentials.",
                "Live broker account",
                "Broker-led copy trading",
                json.dumps(["CRYPTO", "FUTURES", "COPY_TRADING"]),
                "MEDIUM",
                1,
                "ACTIVE",
                "VERIFIED",
                1,
            ),
        )
        conn.execute(
            """
            INSERT INTO follow_relationships (id, follower_user_id, host_user_id, status)
            VALUES (?, ?, ?, 'ACTIVE')
            ON CONFLICT (follower_user_id, host_user_id)
            DO UPDATE SET status = 'ACTIVE', updated_at = CURRENT_TIMESTAMP
            """,
            (str(uuid4()), DEMO_FOLLOWER_ID, DEFAULT_HOST_USER_ID),
        )
        conn.commit()


def _trade_order_id(trade: dict[str, Any]) -> str:
    for key in ("trade_id", "fill_id", "id"):
        value = trade.get(key)
        if value:
            return str(value)
    return "derived-" + _canonical_hash({key: trade.get(key) for key in (
        "order_id", "exchange_order_id", "tradingsymbol", "transaction_type", "average_price",
        "filled_quantity", "quantity", "created_at", "fill_timestamp", "timestamp",
    )})


def _trade_symbol(trade: dict[str, Any]) -> str:
    return str(trade.get("tradingsymbol") or trade.get("symbol") or trade.get("product_symbol") or "")


def _trade_quantity(trade: dict[str, Any]) -> int:
    qty = trade.get("filled_quantity") or trade.get("quantity") or trade.get("size") or 0
    try:
        size = float(qty)
        return int(size) if size > 0 and size.is_integer() else 0
    except (TypeError, ValueError):
        return 0


def _trade_price(trade: dict[str, Any]) -> float:
    price = trade.get("average_price") or trade.get("price") or trade.get("fill_price") or 0
    try:
        return float(price)
    except (TypeError, ValueError):
        return 0.0


def _number(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _first_number(payload: dict[str, Any], keys: tuple[str, ...]) -> float:
    for key in keys:
        if key in payload and payload[key] is not None:
            return _number(payload[key])
    return 0.0


def _trade_fee(trade: dict[str, Any]) -> float:
    return _first_number(
        trade,
        (
            "fee",
            "fees",
            "commission",
            "brokerage",
            "total_fees",
            "trading_fee",
            "exchange_fee",
        ),
    )


def _wallet_fee(txn: dict[str, Any]) -> float:
    text = " ".join(str(txn.get(key, "")) for key in ("transaction_type", "meta_data", "description", "reason")).lower()
    if not any(word in text for word in ("fee", "commission", "brokerage")):
        return 0.0
    return abs(_first_number(txn, ("amount", "balance_change", "commission", "fee")))


def _trade_pnl(trade: dict[str, Any]) -> float:
    return _first_number(
        trade,
        (
            "pnl",
            "profit",
            "profit_loss",
            "realized_pnl",
            "realised_pnl",
            "realized_profit",
        ),
    )


def _canonical_hash(payload: dict[str, Any]) -> str:
    raw = json.dumps(payload, sort_keys=True, default=str, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _compact_trade_payload(trade: dict[str, Any]) -> dict[str, Any]:
    """Keep only fields needed for copy audit, fees, and retrigger safeguards."""
    meta = trade.get("meta_data") if isinstance(trade.get("meta_data"), dict) else {}
    return {
        key: value
        for key, value in {
            "created_at": trade.get("created_at"),
            "reduce_only": trade.get("reduce_only"),
            "meta_data": {key: meta[key] for key in ("reduce_only", "new_position", "order_size", "order_unfilled_size") if key in meta},
            "commission": trade.get("commission"),
            "fee": trade.get("fee"),
            "realized_pnl": trade.get("realized_pnl"),
            "currency": trade.get("currency") or trade.get("settling_asset_symbol"),
        }.items()
        if value not in (None, {}, "")
    }


def _copy_quantity(host_quantity: int, multiplier: float = 1.0) -> int:
    return max(1, int(round(host_quantity * multiplier)))


def _save_broker_snapshot(
    *,
    host_user_id: str,
    trades: list[dict[str, Any]],
    orders: list[dict[str, Any]] | None = None,
    positions: Any = None,
    margins: Any = None,
    profile: dict[str, Any] | None = None,
    orders_history: list[dict[str, Any]] | None = None,
    wallet_transactions: list[dict[str, Any]] | None = None,
) -> bool:
    snapshot = {
        "profile": profile or {},
        "margins": margins or {},
        "positions": positions or {},
        "orders": orders or [],
        "ordersHistory": orders_history or [],
        "trades": trades,
        "walletTransactions": wallet_transactions or [],
    }
    state_hash = _canonical_hash(snapshot)
    with get_db() as conn:
        result = conn.execute(
            """
            INSERT OR IGNORE INTO host_broker_snapshots
            (id, host_user_id, broker, state_hash, profile_payload, margins_payload,
             positions_payload, orders_payload, trades_payload, orders_history_payload,
             wallet_transactions_payload)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid4()),
                host_user_id,
                "DELTA_EXCHANGE",
                state_hash,
                json.dumps(profile or {}, default=str),
                json.dumps(margins or {}, default=str),
                json.dumps(positions or {}, default=str),
                json.dumps(orders or [], default=str),
                json.dumps(trades, default=str),
                json.dumps(orders_history or [], default=str),
                json.dumps(wallet_transactions or [], default=str),
            ),
        )
        # This table supports the live desk, not historical reporting. The
        # compact daily analytics tables retain chart history instead.
        conn.execute(
            """DELETE FROM host_broker_snapshots
               WHERE host_user_id = ? AND broker = ? AND id NOT IN (
                   SELECT id FROM host_broker_snapshots
                   WHERE host_user_id = ? AND broker = ?
                   ORDER BY created_at DESC LIMIT 1
               )""",
            (host_user_id, "DELTA_EXCHANGE", host_user_id, "DELTA_EXCHANGE"),
        )
        conn.commit()
    return bool(result.rowcount)


def sync_host_trades(
    trades: list[dict[str, Any]],
    *,
    host_user_id: str = DEFAULT_HOST_USER_ID,
    orders: list[dict[str, Any]] | None = None,
    positions: Any = None,
    margins: Any = None,
    profile: dict[str, Any] | None = None,
    orders_history: list[dict[str, Any]] | None = None,
    wallet_transactions: list[dict[str, Any]] | None = None,
    capture_snapshot: bool = True,
) -> dict[str, Any]:
    """Persist newly detected host fills and prepare subscriber copy events."""
    snapshot_changed = _save_broker_snapshot(
        host_user_id=host_user_id,
        trades=trades,
        orders=orders,
        positions=positions,
        margins=margins,
        profile=profile,
        orders_history=orders_history,
        wallet_transactions=wallet_transactions,
    ) if capture_snapshot else False
    inserted = 0
    prepared = 0
    with get_db() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(?))", ("host-fills:" + host_user_id,))
        followers = conn.execute(
            """
            SELECT *
            FROM follow_relationships
            WHERE host_user_id = ? AND status = 'ACTIVE'
            """,
            (host_user_id,),
        ).fetchall()

        from app.services.follower_copy_service import timestamp
        from datetime import datetime, timezone
        # Fills arrive newest first. Apply entries before their reductions.
        ordered = sorted(trades, key=lambda row: timestamp(row.get("created_at") or row.get("fill_timestamp") or row.get("timestamp")) or datetime.min.replace(tzinfo=timezone.utc))
        for trade in ordered:
            symbol = _trade_symbol(trade)
            side = str(trade.get("transaction_type") or trade.get("side") or "").upper()
            if not symbol or side not in ("BUY", "SELL"):
                continue

            broker_order_id = _trade_order_id(trade)
            quantity = _trade_quantity(trade)
            if not quantity:
                continue
            average_price = _trade_price(trade)
            from app.services.follower_copy_service import host_net_position
            prior_host_position = host_net_position(conn, host_user_id, symbol)
            event_id = str(uuid4())
            cursor = conn.execute(
                """
                INSERT OR IGNORE INTO host_trade_events
                (id, host_user_id, broker, broker_order_id, trade_symbol, transaction_type,
                 quantity, average_price, product, order_type, filled_quantity, raw_payload)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    event_id,
                    host_user_id,
                    "DELTA_EXCHANGE",
                    broker_order_id,
                    symbol,
                    side,
                    quantity,
                    average_price,
                    str(trade.get("product") or "NRML"),
                    str(trade.get("order_type") or "MARKET"),
                    quantity,
                    json.dumps(_compact_trade_payload(trade), default=str),
                ),
            )
            if cursor.rowcount == 0:
                continue
            else:
                inserted += 1

            from app.services.follower_copy_service import queue_signal
            for follower in followers:
                prepared += queue_signal(
                    conn, event_id, host_user_id, follower, trade, symbol, side, average_price,
                    host_position_before=prior_host_position,
                )
        conn.commit()
    performance_updated = False
    if capture_snapshot:
        from app.services.host_performance_service import sync_host_performance

        sync_host_performance(
            host_user_id,
            trades=trades,
            positions=positions,
            margins=margins,
            wallet_transactions=wallet_transactions or [],
        )
        performance_updated = True
    return {
        "detected": len(trades),
        "newHostTrades": inserted,
        "copyOrdersPrepared": prepared,
        "stateChanged": bool(inserted or prepared or snapshot_changed),
        "snapshotChanged": snapshot_changed,
        "performanceUpdated": performance_updated,
    }


def _host_metrics(host_trades: list[dict[str, Any]], latest_snapshot: dict[str, Any] | None = None) -> dict[str, Any]:
    raw_trades = []
    for row in host_trades:
        try:
            raw_trades.append(json.loads(row.get("raw_payload") or "{}"))
        except json.JSONDecodeError:
            raw_trades.append({})

    total_trades = len(host_trades)
    total_quantity = sum(int(row.get("quantity") or 0) for row in host_trades)
    gross_notional = sum(_number(row.get("quantity")) * _number(row.get("average_price")) for row in host_trades)
    fees = sum(_trade_fee(payload) for payload in raw_trades)
    pnls = [_trade_pnl(payload) for payload in raw_trades if _trade_pnl(payload) != 0]
    winning = len([pnl for pnl in pnls if pnl > 0])
    losing = len([pnl for pnl in pnls if pnl < 0])
    win_rate = (winning / len(pnls) * 100) if pnls else 0
    symbols = sorted({str(row.get("trade_symbol")) for row in host_trades if row.get("trade_symbol")})

    positions_payload = latest_snapshot.get("positions_payload") if latest_snapshot else None
    margins_payload = latest_snapshot.get("margins_payload") if latest_snapshot else None
    orders_payload = latest_snapshot.get("orders_payload") if latest_snapshot else None
    snapshot_payloads = {}
    if latest_snapshot:
        try:
            snapshot_payloads = {
                "orders": json.loads(latest_snapshot.get("orders_payload") or "[]"),
                "ordersHistory": json.loads(latest_snapshot.get("orders_history_payload") or "[]"),
                "trades": json.loads(latest_snapshot.get("trades_payload") or "[]"),
                "walletTransactions": json.loads(latest_snapshot.get("wallet_transactions_payload") or "[]"),
            }
        except json.JSONDecodeError:
            snapshot_payloads = {}
    wallet_transactions = []
    if latest_snapshot:
        # V4 schema intentionally stores compact columns. Until a dedicated
        # wallet column is added, wallet transactions may be present in raw
        # snapshots in future migrations; keep this defensive.
        wallet_transactions = snapshot_payloads.get("walletTransactions", [])
    wallet_fees = sum(_wallet_fee(txn) for txn in wallet_transactions if isinstance(txn, dict))

    daily_pnl: dict[str, float] = {}
    distribution: dict[str, int] = {}
    for row, payload in zip(host_trades, raw_trades):
        symbol = str(row.get("trade_symbol") or "Unknown")
        distribution[symbol] = distribution.get(symbol, 0) + 1
        day = str(row.get("detected_at") or "")[:10]
        pnl = _trade_pnl(payload)
        if day and pnl != 0:
            daily_pnl[day] = daily_pnl.get(day, 0) + pnl

    return {
        "totalTrades": total_trades,
        "totalQuantity": total_quantity,
        "grossNotional": gross_notional,
        "totalFees": fees + wallet_fees,
        "realizedPnl": sum(pnls),
        "winningTrades": winning,
        "losingTrades": losing,
        "winRate": win_rate,
        "symbolsTraded": symbols,
        "latestPositions": json.loads(positions_payload or "{}") if positions_payload else {},
        "latestMargins": json.loads(margins_payload or "{}") if margins_payload else {},
        "latestOrdersCount": len(json.loads(orders_payload or "[]")) if orders_payload else 0,
        "paperExecutions": total_trades,
        "dailyPnl": [{"date": day, "pnl": pnl} for day, pnl in sorted(daily_pnl.items())],
        "tradeDistribution": [{"symbol": symbol, "count": count} for symbol, count in sorted(distribution.items(), key=lambda item: item[1], reverse=True)],
    }


def copy_overview(*, host_user_id: str = DEFAULT_HOST_USER_ID) -> dict[str, Any]:
    with get_db() as conn:
        host_row = conn.execute(
            "SELECT display_name, username FROM host_profiles WHERE user_id = ?",
            (host_user_id,),
        ).fetchone()
        host_trades = conn.execute(
            """
            SELECT * FROM host_trade_events
            WHERE host_user_id = ?
            ORDER BY detected_at DESC
            LIMIT 20
            """,
            (host_user_id,),
        ).fetchall()
        all_host_trades = conn.execute(
            """
            SELECT * FROM host_trade_events
            WHERE host_user_id = ?
            ORDER BY detected_at ASC
            """,
            (host_user_id,),
        ).fetchall()
        latest_snapshot = conn.execute(
            """
            SELECT * FROM host_broker_snapshots
            WHERE host_user_id = ?
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (host_user_id,),
        ).fetchone()
        copy_events = conn.execute(
            """
            SELECT ce.*, up.display_name AS follower_name
            FROM copy_execution_events ce
            LEFT JOIN user_profiles up ON up.user_id = ce.follower_user_id
            WHERE ce.host_user_id = ?
            ORDER BY ce.created_at DESC
            LIMIT 50
            """,
            (host_user_id,),
        ).fetchall()
        subscriber_count = conn.execute(
            """
            SELECT COUNT(*) AS c
            FROM follow_relationships
            WHERE host_user_id = ? AND status = 'ACTIVE'
            """,
            (host_user_id,),
        ).fetchone()["c"]

    return {
        "host": {
            "userId": host_user_id,
            "displayName": host_row["display_name"] if host_row else "Host",
            "username": host_row["username"] if host_row else None,
            "broker": "DELTA_EXCHANGE",
            "mode": "INTERMEDIARY_ONLY",
        },
        "subscribers": {"active": subscriber_count, "executable": 0, "pendingBroker": subscriber_count},
        "hostTrades": [dict(row) for row in host_trades],
        "copyEvents": [dict(row) for row in copy_events],
        "hostMetrics": _host_metrics([dict(row) for row in all_host_trades], dict(latest_snapshot) if latest_snapshot else None),
        "lastBrokerSnapshotAt": latest_snapshot["created_at"] if latest_snapshot else None,
    }
