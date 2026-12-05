"""Compact, broker-sourced host performance analytics.

Delta wallet cashflows are the authoritative closed-outcome source. We retain
daily aggregates and a small recent outcome window instead of mirroring the
exchange's complete fill and wallet history.
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from app.services.time_utils import parse_iso_datetime
from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.db.database import get_db

BROKER = "DELTA_EXCHANGE"
RECENT_OUTCOME_LIMIT = 150
DAILY_RETENTION_DAYS = 730
FRESHNESS_SECONDS = 15 * 60


def _optional_number(value: Any) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def performance_quality(summary: dict[str, Any]) -> dict[str, Any]:
    synced = _timestamp(summary.get("last_synced_at"))
    age = (datetime.now(timezone.utc) - synced).total_seconds() if synced else None
    supported = summary.get("source") == "DELTA_LIVE" and summary.get("broker") == BROKER
    freshness = "UNAVAILABLE" if not supported or age is None or age < 0 else (
        "FRESH" if age <= FRESHNESS_SECONDS else "STALE"
    )
    return {
        "source": summary.get("source") or "UNAVAILABLE",
        "lastSyncedAt": synced.isoformat() if synced else None,
        "freshness": freshness,
        "freshnessThresholdSeconds": FRESHNESS_SECONDS,
        "historyStart": summary.get("history_start"),
        "historyEnd": summary.get("history_end"),
        "coverage": "BOUNDED_WINDOW" if summary.get("history_start") else "UNAVAILABLE",
        "historyComplete": False,
        "coverageNote": "Observed broker wallet window only. Pagination completeness and gaps are unknown; dates do not establish a full track record.",
    }


def public_host_performance(summary: dict[str, Any], daily: list[dict[str, Any]]) -> dict[str, Any]:
    """Project stored broker observations without using legacy marketing snapshots."""
    quality = performance_quality(summary)
    supported = quality["freshness"] != "UNAVAILABLE"
    observed = supported and bool(summary.get("history_start")) and bool(summary.get("history_end"))

    def metric(key: str) -> float | None:
        return _optional_number(summary.get(key)) if observed else None

    total, wins, losses = metric("total_trades"), metric("winning_trades"), metric("losing_trades")
    profit, loss = metric("gross_profit"), metric("gross_loss")
    result = dict.fromkeys((
        "return7d", "return30d", "return90d", "return6m", "return1y", "returnAllTime",
        "maxDrawdown", "currentDrawdown", "averageRisk", "bestTrade", "worstTrade",
        "riskAdjustedReturn", "consistencyScore", "averageDuration",
    ))
    result.update({
        "source": quality["source"],
        "currency": summary.get("currency") if supported else None,
        "totalTrades": total, "winningTrades": wins, "losingTrades": losses,
        "winRate": wins / total * 100 if total and wins is not None else None,
        "profitFactor": profit / loss if loss and profit is not None else None,
        "averageWinner": profit / wins if wins and profit is not None else None,
        "averageLoser": -loss / losses if losses and loss is not None else None,
        "totalRealizedPnl": metric("realized_pnl"),
        "trackRecordLength": "Observed wallet window" if observed else "No broker history",
        "dataQuality": quality,
        "daily": [
            {"date": str(row["snapshot_date"]), "equity": _optional_number(row.get("equity")),
             "netPnl": _optional_number(row.get("net_pnl"))}
            for row in daily
            if supported and row.get("broker") == summary.get("broker")
            and row.get("currency") == summary.get("currency")
        ],
    })
    return result


def _number(value: Any) -> float:
    try:
        number = float(value or 0)
        return number if math.isfinite(number) else 0.0
    except (TypeError, ValueError):
        return 0.0


def _timestamp(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not value:
        return None
    try:
        parsed = parse_iso_datetime(value)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _position_rows(raw: Any) -> list[dict[str, Any]]:
    if isinstance(raw, list):
        rows = raw
    elif isinstance(raw, dict):
        rows = raw.get("net") or raw.get("positions") or raw.get("result") or []
    else:
        rows = []
    return [row for row in rows if isinstance(row, dict)]


def _account_values(margins: Any) -> tuple[float, float, str]:
    delta = margins.get("delta", {}) if isinstance(margins, dict) else {}
    if not isinstance(delta, dict) or _optional_number(delta.get("net")) is None:
        raise ValueError("Broker equity is unavailable; keep the last performance observation.")
    available = delta.get("available", {}) if isinstance(delta.get("available"), dict) else {}
    return (
        _number(delta.get("net")),
        _number(available.get("live_balance") or available.get("cash")),
        str(delta.get("currency") or "USD"),
    )


def _fill_key(payload: dict[str, Any]) -> str:
    return str(payload.get("trade_id") or payload.get("id") or payload.get("fill_id") or "")


def _transaction_fill_id(payload: dict[str, Any]) -> str:
    meta = payload.get("meta_data") if isinstance(payload.get("meta_data"), dict) else {}
    return str(meta.get("fill_uuid") or payload.get("fill_uuid") or "")


def _wallet_type(payload: dict[str, Any]) -> str:
    return str(payload.get("transaction_type") or "").lower()


def _wallet_id(payload: dict[str, Any], index: int) -> str:
    value = payload.get("uuid") or payload.get("id")
    if value:
        return str(value)
    return f"wallet-{_transaction_fill_id(payload)}-{payload.get('created_at')}-{index}"


def _outcomes(
    trades: list[dict[str, Any]], wallet_transactions: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    fills = {_fill_key(fill): fill for fill in trades if _fill_key(fill)}
    fees_by_fill: dict[str, float] = defaultdict(float)
    for transaction in wallet_transactions:
        if _wallet_type(transaction) == "commission":
            fees_by_fill[_transaction_fill_id(transaction)] += abs(_number(transaction.get("amount")))

    outcomes: list[dict[str, Any]] = []
    for index, transaction in enumerate(wallet_transactions):
        if _wallet_type(transaction) != "cashflow":
            continue
        occurred_at = _timestamp(transaction.get("created_at"))
        if not occurred_at:
            continue
        meta = transaction.get("meta_data") if isinstance(transaction.get("meta_data"), dict) else {}
        fill_id = _transaction_fill_id(transaction)
        fill = fills.get(fill_id, {})
        position_size = _number(meta.get("position_size"))
        side = str(fill.get("transaction_type") or fill.get("side") or "").upper()
        if not side and position_size:
            side = "BUY" if position_size > 0 else "SELL"
        realized = _number(transaction.get("amount"))
        fee = fees_by_fill.get(fill_id, 0.0) if fill_id else 0.0
        outcomes.append(
            {
                "id": _wallet_id(transaction, index),
                "broker_fill_id": fill_id or None,
                "symbol": str(meta.get("product_symbol") or fill.get("tradingsymbol") or fill.get("product_symbol") or "Unknown"),
                "side": side or None,
                "quantity": abs(position_size or _number(fill.get("quantity") or fill.get("size"))),
                "entry_price": _number(meta.get("entry_price")),
                "exit_price": _number(meta.get("exit_price")),
                "realized_pnl": realized,
                "fees": fee,
                "net_pnl": realized - fee,
                "currency": str(transaction.get("asset_symbol") or fill.get("currency") or "USD"),
                "occurred_at": occurred_at,
            }
        )
    return outcomes


def sync_host_performance(
    host_user_id: str,
    *,
    trades: list[dict[str, Any]],
    positions: Any,
    margins: Any,
    wallet_transactions: list[dict[str, Any]],
    observed_at: datetime | None = None,
) -> dict[str, Any]:
    """Calculate analytics from live Delta data and persist only compact values."""
    now = observed_at or datetime.now(timezone.utc)
    equity, available, account_currency = _account_values(margins)
    position_rows = _position_rows(positions)
    unrealized = sum(_number(row.get("unrealized_pnl")) for row in position_rows)
    largest_position = max(
        (
            abs(_number(row.get("quantity") or row.get("size")))
            * _number(row.get("last_price") or row.get("mark_price") or row.get("average_price") or row.get("entry_price"))
            for row in position_rows
        ),
        default=0.0,
    )
    transactions: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, row in enumerate(wallet_transactions):
        if not isinstance(row, dict):
            raise ValueError("Malformed broker wallet transaction.")
        kind = _wallet_type(row)
        if kind in {"cashflow", "commission", "funding"} or "deposit" in kind or "withdraw" in kind:
            if _timestamp(row.get("created_at")) is None or _optional_number(row.get("amount")) is None:
                raise ValueError("Broker wallet amount or timestamp is unavailable.")
            if str(row.get("asset_symbol") or account_currency) != account_currency:
                raise ValueError("Mixed wallet currencies require separate performance aggregates.")
        identity = _wallet_id(row, index)
        if identity not in seen:
            seen.add(identity)
            transactions.append(row)
    outcomes = _outcomes(trades, transactions)
    outcome_by_id = {row["id"]: row for row in outcomes}

    daily: dict[date, dict[str, Any]] = defaultdict(
        lambda: {
            "realized": 0.0,
            "fees": 0.0,
            "funding": 0.0,
            "deposits": 0.0,
            "withdrawals": 0.0,
            "trades": 0,
            "wins": 0,
            "losses": 0,
            "gross_profit": 0.0,
            "gross_loss": 0.0,
        }
    )
    history_times: list[datetime] = []
    for transaction in transactions:
        occurred_at = _timestamp(transaction.get("created_at"))
        if not occurred_at:
            continue
        history_times.append(occurred_at)
        bucket = daily[occurred_at.date()]
        amount = _number(transaction.get("amount"))
        kind = _wallet_type(transaction)
        if kind == "cashflow":
            bucket["realized"] += amount
        elif kind == "commission":
            bucket["fees"] += abs(amount)
        elif kind == "funding":
            bucket["funding"] += amount
        elif "deposit" in kind:
            bucket["deposits"] += abs(amount)
        elif "withdraw" in kind:
            bucket["withdrawals"] += abs(amount)

    for outcome in outcomes:
        bucket = daily[outcome["occurred_at"].date()]
        bucket["trades"] += 1
        if outcome["net_pnl"] > 0:
            bucket["wins"] += 1
            bucket["gross_profit"] += outcome["net_pnl"]
        elif outcome["net_pnl"] < 0:
            bucket["losses"] += 1
            bucket["gross_loss"] += abs(outcome["net_pnl"])

    # Position realized P&L has no reliable daily/window scope. Only wallet
    # cashflows contribute to closed performance, including on empty windows.
    daily[now.date()]
    total_realized = sum(bucket["realized"] for bucket in daily.values())
    total_fees = sum(bucket["fees"] for bucket in daily.values())
    total_funding = sum(bucket["funding"] for bucket in daily.values())
    total_pnl = total_realized + total_funding - total_fees + unrealized
    currency = next((row["currency"] for row in outcomes if row["currency"]), account_currency)

    with get_db() as conn:
        for snapshot_date, bucket in daily.items():
            current_day = snapshot_date == now.date()
            net_pnl = bucket["realized"] + bucket["funding"] - bucket["fees"]
            conn.execute(
                """
                INSERT INTO host_performance_daily
                (host_user_id, broker, snapshot_date, currency, equity, available_balance,
                 realized_pnl, unrealized_pnl, fees, funding, deposits, withdrawals,
                 net_pnl, trade_count, winning_trades, losing_trades, gross_profit, gross_loss)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (host_user_id, broker, snapshot_date) DO UPDATE SET
                    currency = EXCLUDED.currency,
                    equity = COALESCE(EXCLUDED.equity, host_performance_daily.equity),
                    available_balance = COALESCE(EXCLUDED.available_balance, host_performance_daily.available_balance),
                    realized_pnl = EXCLUDED.realized_pnl,
                    unrealized_pnl = CASE WHEN EXCLUDED.equity IS NULL
                        THEN host_performance_daily.unrealized_pnl ELSE EXCLUDED.unrealized_pnl END,
                    fees = EXCLUDED.fees, funding = EXCLUDED.funding,
                    deposits = EXCLUDED.deposits, withdrawals = EXCLUDED.withdrawals,
                    net_pnl = EXCLUDED.net_pnl, trade_count = EXCLUDED.trade_count,
                    winning_trades = EXCLUDED.winning_trades, losing_trades = EXCLUDED.losing_trades,
                    gross_profit = EXCLUDED.gross_profit, gross_loss = EXCLUDED.gross_loss,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (
                    host_user_id,
                    BROKER,
                    snapshot_date.isoformat(),
                    currency,
                    equity if current_day else None,
                    available if current_day else None,
                    bucket["realized"],
                    unrealized if current_day else 0,
                    bucket["fees"],
                    bucket["funding"],
                    bucket["deposits"],
                    bucket["withdrawals"],
                    net_pnl,
                    bucket["trades"],
                    bucket["wins"],
                    bucket["losses"],
                    bucket["gross_profit"],
                    bucket["gross_loss"],
                ),
            )

        for outcome in outcome_by_id.values():
            conn.execute(
                """
                INSERT INTO host_recent_performance_trades
                (id, host_user_id, broker, broker_fill_id, symbol, side, quantity,
                 entry_price, exit_price, realized_pnl, fees, net_pnl, currency, occurred_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET
                    symbol = EXCLUDED.symbol, side = EXCLUDED.side, quantity = EXCLUDED.quantity,
                    entry_price = EXCLUDED.entry_price, exit_price = EXCLUDED.exit_price,
                    realized_pnl = EXCLUDED.realized_pnl, fees = EXCLUDED.fees,
                    net_pnl = EXCLUDED.net_pnl, currency = EXCLUDED.currency,
                    occurred_at = EXCLUDED.occurred_at
                """,
                (
                    outcome["id"], host_user_id, BROKER, outcome["broker_fill_id"], outcome["symbol"],
                    outcome["side"], outcome["quantity"], outcome["entry_price"], outcome["exit_price"],
                    outcome["realized_pnl"], outcome["fees"], outcome["net_pnl"], outcome["currency"],
                    outcome["occurred_at"],
                ),
            )

        wins = sum(1 for row in outcomes if row["net_pnl"] > 0)
        losses = sum(1 for row in outcomes if row["net_pnl"] < 0)
        gross_profit = sum(row["net_pnl"] for row in outcomes if row["net_pnl"] > 0)
        gross_loss = sum(abs(row["net_pnl"]) for row in outcomes if row["net_pnl"] < 0)
        conn.execute(
            """
            INSERT INTO host_performance_summary
            (host_user_id, broker, currency, equity, available_balance, realized_pnl,
             unrealized_pnl, fees, funding, total_pnl, total_trades, winning_trades,
             losing_trades, gross_profit, gross_loss, largest_position, history_start, history_end,
             source, last_synced_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (host_user_id) DO UPDATE SET
                broker = EXCLUDED.broker, currency = EXCLUDED.currency, equity = EXCLUDED.equity,
                available_balance = EXCLUDED.available_balance, realized_pnl = EXCLUDED.realized_pnl,
                unrealized_pnl = EXCLUDED.unrealized_pnl, fees = EXCLUDED.fees,
                funding = EXCLUDED.funding, total_pnl = EXCLUDED.total_pnl,
                total_trades = EXCLUDED.total_trades, winning_trades = EXCLUDED.winning_trades,
                losing_trades = EXCLUDED.losing_trades, gross_profit = EXCLUDED.gross_profit,
                gross_loss = EXCLUDED.gross_loss, largest_position = EXCLUDED.largest_position,
                history_start = EXCLUDED.history_start, history_end = EXCLUDED.history_end,
                source = EXCLUDED.source, last_synced_at = EXCLUDED.last_synced_at
            """,
            (
                host_user_id, BROKER, currency, equity, available, total_realized, unrealized,
                total_fees, total_funding, total_pnl, len(outcomes), wins, losses,
                gross_profit, gross_loss, largest_position,
                min(history_times) if history_times else None,
                max(history_times) if history_times else None,
                "DELTA_LIVE",
                now,
            ),
        )
        conn.execute(
            """
            DELETE FROM host_recent_performance_trades
            WHERE host_user_id = ? AND id NOT IN (
                SELECT id FROM host_recent_performance_trades
                WHERE host_user_id = ? ORDER BY occurred_at DESC LIMIT ?
            )
            """,
            (host_user_id, host_user_id, RECENT_OUTCOME_LIMIT),
        )
        cutoff = (now.date() - timedelta(days=DAILY_RETENTION_DAYS)).isoformat()
        conn.execute(
            "DELETE FROM host_performance_daily WHERE host_user_id = ? AND snapshot_date < ?",
            (host_user_id, cutoff),
        )
        conn.commit()

    return {
        "dailyRows": len(daily),
        "recentOutcomes": len(outcomes),
        "source": "DELTA_LIVE",
    }


def _max_drawdown(equities: list[float]) -> float | None:
    if len(equities) < 2:
        return None
    peak = equities[0]
    maximum = 0.0
    for equity in equities:
        peak = max(peak, equity)
        if peak > 0:
            maximum = max(maximum, (peak - equity) / peak * 100)
    return maximum


def host_performance_overview(
    host_user_id: str,
    days: int = 30,
    *,
    page: int = 1,
    page_size: int = 10,
) -> dict[str, Any]:
    cutoff = (datetime.now(timezone.utc).date() - timedelta(days=days - 1)).isoformat()
    with get_db() as conn:
        summary_row = conn.execute(
            "SELECT * FROM host_performance_summary WHERE host_user_id = ?",
            (host_user_id,),
        ).fetchone()
        daily_rows = conn.execute(
            """SELECT * FROM host_performance_daily
               WHERE host_user_id = ? AND snapshot_date >= ?
               ORDER BY snapshot_date""",
            (host_user_id, cutoff),
        ).fetchall()
        outcome_rows = conn.execute(
            """SELECT * FROM host_recent_performance_trades
               WHERE host_user_id = ? AND occurred_at >= ?
               ORDER BY occurred_at DESC""",
            (host_user_id, cutoff),
        ).fetchall()
        total_outcomes = len(outcome_rows)
        total_pages = math.ceil(total_outcomes / page_size) if total_outcomes else 0
        current_page = min(page, total_pages) if total_pages else 1
        recent_rows = conn.execute(
            """SELECT * FROM host_recent_performance_trades
               WHERE host_user_id = ? AND occurred_at >= ?
               ORDER BY occurred_at DESC LIMIT ? OFFSET ?""",
            (host_user_id, cutoff, page_size, (current_page - 1) * page_size),
        ).fetchall()
        latest_snapshot = None if summary_row else conn.execute(
            """SELECT trades_payload, positions_payload, margins_payload, wallet_transactions_payload, created_at
               FROM host_broker_snapshots WHERE host_user_id = ?
               ORDER BY created_at DESC LIMIT 1""",
            (host_user_id,),
        ).fetchone()

    if not summary_row and latest_snapshot and _timestamp(latest_snapshot["created_at"]):
        def payload(name: str, fallback: str) -> Any:
            try:
                return json.loads(latest_snapshot.get(name) or fallback)
            except (TypeError, json.JSONDecodeError):
                return json.loads(fallback)

        sync_host_performance(
            host_user_id,
            trades=payload("trades_payload", "[]"),
            positions=payload("positions_payload", "{}"),
            margins=payload("margins_payload", "{}"),
            wallet_transactions=payload("wallet_transactions_payload", "[]"),
            observed_at=_timestamp(latest_snapshot["created_at"]),
        )
        return host_performance_overview(host_user_id, days=days, page=page, page_size=page_size)

    summary = dict(summary_row) if summary_row else {}
    rows = [dict(row) for row in daily_rows]
    analytics_outcomes = [dict(row) for row in outcome_rows]
    outcomes = [dict(row) for row in recent_rows]
    cumulative = 0.0
    peak = 0.0
    chart: list[dict[str, Any]] = []
    for row in rows:
        daily_pnl = _number(row.get("net_pnl"))
        cumulative += daily_pnl
        peak = max(peak, cumulative)
        chart.append(
            {
                "date": str(row["snapshot_date"]),
                "equity": _number(row["equity"]) if row.get("equity") is not None else None,
                "dailyPnl": daily_pnl,
                "cumulativePnl": cumulative,
                "drawdown": min(cumulative - peak, 0),
                "fees": _number(row.get("fees")),
                "funding": _number(row.get("funding")),
            }
        )

    wins = sum(int(row.get("winning_trades") or 0) for row in rows)
    losses = sum(int(row.get("losing_trades") or 0) for row in rows)
    closed = wins + losses
    gross_profit = sum(_number(row.get("gross_profit")) for row in rows)
    gross_loss = sum(_number(row.get("gross_loss")) for row in rows)
    realized_net = sum(_number(row.get("net_pnl")) for row in rows)
    current_unrealized = _number(summary.get("unrealized_pnl"))
    exact_equities = [_number(row["equity"]) for row in rows if row.get("equity") is not None]
    best = max((_number(row.get("net_pnl")) for row in analytics_outcomes), default=None)
    worst = min((_number(row.get("net_pnl")) for row in analytics_outcomes), default=None)

    instruments: dict[str, dict[str, Any]] = defaultdict(lambda: {"pnl": 0.0, "trades": 0})
    sessions: dict[str, dict[str, Any]] = {
        "Asia": {"trades": 0, "pnl": 0.0},
        "London": {"trades": 0, "pnl": 0.0},
        "New York": {"trades": 0, "pnl": 0.0},
        "Sydney": {"trades": 0, "pnl": 0.0},
    }
    for row in analytics_outcomes:
        symbol = str(row.get("symbol") or "Unknown")
        pnl = _number(row.get("net_pnl"))
        instruments[symbol]["pnl"] += pnl
        instruments[symbol]["trades"] += 1
        occurred_at = _timestamp(row.get("occurred_at")) or datetime.now(timezone.utc)
        hour = occurred_at.hour
        session = "Asia" if hour < 8 else "London" if hour < 13 else "New York" if hour < 21 else "Sydney"
        sessions[session]["trades"] += 1
        sessions[session]["pnl"] += pnl

    recent: list[dict[str, Any]] = []
    for row in outcomes:
        symbol = str(row.get("symbol") or "Unknown")
        pnl = _number(row.get("net_pnl"))
        occurred_at = _timestamp(row.get("occurred_at")) or datetime.now(timezone.utc)
        recent.append(
            {
                "id": row["id"], "date": occurred_at.isoformat(), "symbol": symbol,
                "side": row.get("side"), "quantity": _number(row.get("quantity")),
                "entryPrice": _number(row.get("entry_price")), "exitPrice": _number(row.get("exit_price")),
                "realizedPnl": _number(row.get("realized_pnl")), "fees": _number(row.get("fees")),
                "netPnl": pnl, "currency": row.get("currency") or summary.get("currency") or "USD",
            }
        )

    monthly: dict[str, float] = defaultdict(float)
    for point in chart:
        monthly[point["date"][:7]] += point["dailyPnl"]

    return {
        "periodDays": days,
        "summary": {
            "currency": summary.get("currency") or "USD",
            "equity": _number(summary.get("equity")),
            "availableBalance": _number(summary.get("available_balance")),
            "realizedPnl": realized_net,
            "unrealizedPnl": current_unrealized,
            "totalPnl": realized_net + current_unrealized,
            "fees": sum(_number(row.get("fees")) for row in rows),
            "funding": sum(_number(row.get("funding")) for row in rows),
            "totalTrades": sum(int(row.get("trade_count") or 0) for row in rows),
            "closedTrades": closed,
            "winningTrades": wins,
            "losingTrades": losses,
            "winRate": (wins / closed * 100) if closed else None,
            "profitFactor": (gross_profit / gross_loss) if gross_loss else (None if not gross_profit else None),
            "averageWin": (gross_profit / wins) if wins else None,
            "averageLoss": (gross_loss / losses) if losses else None,
            "bestTrade": best,
            "worstTrade": worst,
            "maxDrawdownPct": _max_drawdown(exact_equities),
            "largestPosition": _number(summary.get("largest_position")),
        },
        "chart": chart,
        "breakdown": [
            {"symbol": symbol, "pnl": values["pnl"], "trades": values["trades"]}
            for symbol, values in sorted(instruments.items(), key=lambda item: abs(item[1]["pnl"]), reverse=True)
        ],
        "monthly": [{"month": month, "pnl": pnl} for month, pnl in sorted(monthly.items())],
        "sessions": [{"name": name, **values} for name, values in sessions.items() if values["trades"]],
        "recentTrades": recent,
        "pagination": {
            "page": current_page,
            "pageSize": page_size,
            "totalItems": total_outcomes,
            "totalPages": total_pages,
        },
        "dataQuality": {
            **performance_quality(summary),
            "closedOutcomeMetricsAvailable": bool(closed),
            "equityHistoryAvailable": len(exact_equities) >= 2,
            "retentionDays": DAILY_RETENTION_DAYS,
            "recentOutcomeLimit": RECENT_OUTCOME_LIMIT,
        },
    }
