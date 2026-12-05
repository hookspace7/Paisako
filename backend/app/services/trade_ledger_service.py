"""Persist broker and copy-trade accounting in a normalized subscriber ledger."""
from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timezone
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from app.db.database import get_db
from app.services.copy_pricing import CopyPricingError, finite_number, paid_fee, prepare_copy_quote


def _number(value: Any) -> float:
    try:
        result = float(value or 0)
        return result if math.isfinite(result) else 0.0
    except (TypeError, ValueError):
        return 0.0


def _positions(raw: Any) -> list[dict[str, Any]]:
    if isinstance(raw, list):
        return [item for item in raw if isinstance(item, dict)]
    if isinstance(raw, dict):
        values = raw.get("net") or raw.get("positions") or raw.get("day") or []
        return [item for item in values if isinstance(item, dict)] if isinstance(values, list) else []
    return []


def _fee(payload: dict[str, Any]) -> float:
    return paid_fee(payload)


def _json(payload: Any) -> str:
    return json.dumps(payload, default=str, separators=(",", ":"))


def _trade_id(trade: dict[str, Any]) -> str:
    explicit = trade.get("trade_id") or trade.get("id") or trade.get("fill_id")
    if explicit is not None and str(explicit):
        return str(explicit)
    stable = _json({key: trade.get(key) for key in (
        "order_id", "tradingsymbol", "transaction_type", "quantity", "average_price",
        "created_at", "fill_timestamp", "timestamp",
    )})
    return "derived-" + hashlib.sha256(stable.encode()).hexdigest()[:32]


def persist_trade_ledger(user_id: str, broker: str, positions: Any, trades: Any, orders: Any,
                         *, marks: dict[str, float] | None = None, currency: str = "USD",
                         mark_source: str = "BROKER",
                         contract_specs: dict[str, dict[str, Any]] | None = None,
                         mark_observed_at: dict[str, datetime] | None = None) -> set[str]:
    """Persist broker facts and value open copies using explicitly fresh marks.

    Callers supplying marks must have fetched them in this operation. Position
    snapshots are never promoted to fresh quotes. contract_specs must come from
    prepare_copy_quote; missing stored multipliers cannot default to one.
    Returns symbols whose copy valuations were actually updated.
    """
    now = datetime.now(timezone.utc)
    broker = (broker or "unknown").lower()
    position_rows = _positions(positions)
    trade_rows = trades if isinstance(trades, list) else []
    order_rows = orders if isinstance(orders, list) else []
    marks = {str(key).removeprefix("DELTA:"): _number(value) for key, value in (marks or {}).items()}
    contract_specs = {str(key).removeprefix("DELTA:"): value for key, value in (contract_specs or {}).items()}
    mark_observed_at = {str(key).removeprefix("DELTA:"): value for key, value in (mark_observed_at or {}).items()}
    updated_symbols: set[str] = set()
    orders_by_id = {str(row.get("order_id") or row.get("id")): row for row in order_rows if isinstance(row, dict)}

    with get_db() as conn:
        copy_rows = conn.execute("""SELECT id, follower_order_id FROM copy_execution_events
            WHERE follower_user_id = ? AND follower_order_id IS NOT NULL""", (user_id,)).fetchall()
        copy_by_order = {str(row["follower_order_id"]): row["id"] for row in copy_rows}
        open_keys: set[tuple[str, str, str]] = set()

        for raw in position_rows:
            signed_quantity = _number(raw.get("quantity") or raw.get("size"))
            if not signed_quantity:
                continue
            symbol = str(raw.get("tradingsymbol") or raw.get("product_symbol") or raw.get("symbol") or "").removeprefix("DELTA:")
            if not symbol:
                continue
            exchange = str(raw.get("exchange") or "")
            product = str(raw.get("product") or "")
            side = "BUY" if signed_quantity > 0 else "SELL"
            quantity = abs(signed_quantity)
            entry = _number(raw.get("average_price") or raw.get("entry_price"))
            current = _number(raw.get("last_price") or raw.get("mark_price") or raw.get("spot_price"))
            realized = _number(raw.get("realized_pnl"))
            unrealized = _number(raw.get("unrealized_pnl"))
            fees = _fee(raw)
            total = _number(raw.get("pnl")) if raw.get("pnl") is not None else realized + unrealized - fees
            record_id = str(uuid5(NAMESPACE_URL, f"position:{user_id}:{broker}:{exchange}:{symbol}:{product}"))
            conn.execute("""INSERT INTO broker_position_records
                (id, user_id, broker, exchange, symbol, product, side, quantity, entry_price, current_price,
                 realized_pnl, unrealized_pnl, fees, total_pnl, currency, status, last_synced_at, raw_payload)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)
                ON CONFLICT (user_id, broker, exchange, symbol, product) DO UPDATE SET
                 side = EXCLUDED.side, quantity = EXCLUDED.quantity, entry_price = EXCLUDED.entry_price,
                 current_price = EXCLUDED.current_price, realized_pnl = EXCLUDED.realized_pnl,
                 unrealized_pnl = EXCLUDED.unrealized_pnl, fees = EXCLUDED.fees, total_pnl = EXCLUDED.total_pnl,
                 currency = EXCLUDED.currency, status = 'OPEN', closed_at = NULL,
                 last_synced_at = EXCLUDED.last_synced_at, raw_payload = EXCLUDED.raw_payload""",
                (record_id, user_id, broker, exchange, symbol, product, side, quantity, entry, current,
                 realized, unrealized, fees, total, raw.get("currency") or currency, now, _json(raw)))
            open_keys.add((exchange, symbol, product))

        # None means the broker position call failed. An empty list is a successful
        # response with no positions and may close previously open records.
        if positions is not None:
            existing = conn.execute("""SELECT id, exchange, symbol, product FROM broker_position_records
                WHERE user_id = ? AND broker = ? AND status = 'OPEN'""", (user_id, broker)).fetchall()
            for row in existing:
                if (row["exchange"], row["symbol"], row["product"]) not in open_keys:
                    conn.execute("""UPDATE broker_position_records SET status = 'CLOSED', quantity = 0,
                        closed_at = ?, last_synced_at = ? WHERE id = ?""", (now, now, row["id"]))

        for raw in trade_rows:
            if not isinstance(raw, dict):
                continue
            trade_id = _trade_id(raw)
            order_id = str(raw.get("order_id") or "") or None
            copy_event_id = copy_by_order.get(order_id or "")
            symbol = str(raw.get("tradingsymbol") or raw.get("product_symbol") or raw.get("symbol") or "").removeprefix("DELTA:")
            if not symbol:
                continue
            quantity = abs(_number(raw.get("filled_quantity") or raw.get("quantity") or raw.get("size")))
            price = _number(raw.get("average_price") or raw.get("price"))
            fees = _fee(raw)
            executed_at = raw.get("created_at") or raw.get("fill_timestamp") or raw.get("exchange_timestamp") or raw.get("timestamp")
            record_id = str(uuid5(NAMESPACE_URL, f"trade:{user_id}:{broker}:{trade_id}"))
            conn.execute("""INSERT INTO broker_trade_records
                (id, user_id, broker, broker_trade_id, broker_order_id, copy_event_id, source, exchange,
                 symbol, product, side, quantity, execution_price, fees, currency, order_type,
                 executed_at, last_synced_at, raw_payload, order_payload)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (user_id, broker, broker_trade_id) DO UPDATE SET
                 broker_order_id = EXCLUDED.broker_order_id, copy_event_id = EXCLUDED.copy_event_id,
                 source = EXCLUDED.source, quantity = EXCLUDED.quantity, execution_price = EXCLUDED.execution_price,
                 fees = EXCLUDED.fees, last_synced_at = EXCLUDED.last_synced_at,
                 raw_payload = EXCLUDED.raw_payload, order_payload = EXCLUDED.order_payload""",
                (record_id, user_id, broker, trade_id, order_id, copy_event_id, "COPY" if copy_event_id else "REAL",
                 raw.get("exchange") or "", symbol, raw.get("product") or "",
                 str(raw.get("transaction_type") or raw.get("side") or "").upper(), quantity, price, fees,
                 raw.get("currency") or currency, raw.get("order_type"), executed_at, now, _json(raw),
                 _json(orders_by_id.get(order_id or "")) if order_id in orders_by_id else None))

        copies = conn.execute("""SELECT * FROM copy_execution_events WHERE follower_user_id = ?
            AND closed_at IS NULL AND COALESCE(signal_kind, 'OPEN') = 'OPEN'
            AND status IN ('PAPER_EXECUTED', 'EXECUTED', 'PARTIAL', 'SUBMITTED')
            FOR UPDATE""", (user_id,)).fetchall() if broker == "delta" else []
        for event in copies:
            symbol = str(event["copy_symbol"]).removeprefix("DELTA:")
            current = marks.get(symbol, 0)
            observed_at = mark_observed_at.get(symbol, now)
            if current <= 0 or not isinstance(observed_at, datetime) or observed_at.tzinfo is None:
                continue
            if not -5 <= (now - observed_at).total_seconds() <= 60:
                continue
            spec = contract_specs.get(symbol) or {}
            multiplier = finite_number(event.get("contract_value"))
            if multiplier is None:
                multiplier = finite_number(spec.get("contract_value"))
            pnl_currency = spec.get("currency") or event.get("currency")
            if multiplier is None or multiplier <= 0 or not pnl_currency:
                continue
            if spec and (finite_number(spec.get("contract_value")) != multiplier
                         or (event.get("contract_value") is not None and event.get("currency") != pnl_currency)):
                continue

            fills = conn.execute("""SELECT * FROM broker_trade_records WHERE copy_event_id = ?
                AND user_id = ? AND broker = ?""", (event["id"], user_id, broker)).fetchall()
            filled = _number(event["filled_quantity"])
            execution = _number(event["execution_price"])
            fees = _number(event["fees"])
            # Broker history can be a truncated window. Never replace a known
            # execution with fewer fills, nor discard allocated closing fees.
            fill_quantity = sum(_number(row["quantity"]) for row in fills)
            remaining = event.get("remaining_quantity")
            reduced = remaining is not None and _number(remaining) < filled
            if event["execution_mode"] != "PAPER" and fill_quantity > 0 and fill_quantity >= filled and not reduced:
                if any(_number(row["execution_price"]) <= 0 for row in fills):
                    continue
                filled = fill_quantity
                execution = sum(_number(row["quantity"]) * _number(row["execution_price"]) for row in fills) / filled
                fees = sum(_number(row["fees"]) for row in fills)
            remaining = finite_number(remaining) if remaining is not None else filled
            if remaining is None or not 0 < remaining <= filled or execution <= 0:
                continue
            side = str(event["transaction_type"]).upper()
            if side not in {"BUY", "SELL"}:
                continue
            direction = 1 if side == "BUY" else -1
            unrealized = (current - execution) * remaining * multiplier * direction
            total = _number(event["realized_pnl"]) + unrealized - fees
            if not math.isfinite(unrealized) or not math.isfinite(total):
                continue
            payload = _json([dict(row) for row in fills]) if fills else event["broker_payload"]
            result = conn.execute("""UPDATE copy_execution_events SET filled_quantity = ?, execution_price = ?, current_price = ?,
                unrealized_pnl = ?, fees = ?, total_pnl = ?, currency = ?, executed_at = COALESCE(executed_at, updated_at::timestamptz),
                broker_payload = ?, price_source = ?, last_synced_at = ?, contract_value = ?
                WHERE id = ? AND closed_at IS NULL AND COALESCE(signal_kind, 'OPEN') = 'OPEN'
                AND (last_synced_at IS NULL OR last_synced_at <= ?)""",
                (filled, execution, current, unrealized, fees, total, pnl_currency, payload,
                 mark_source, observed_at, multiplier, event["id"], observed_at))
            if result.rowcount:
                updated_symbols.add(symbol)
        conn.commit()
    return updated_symbols


def refresh_copy_marks(user_id: str) -> dict[str, Any]:
    """Best-effort live mark-to-market for executed copy records.

    Delta ticker reads are public, so paper-copy results keep moving even when
    the subscriber has not linked a live execution account.
    """
    with get_db() as conn:
        rows = conn.execute("""SELECT DISTINCT copy_symbol FROM copy_execution_events
            WHERE follower_user_id = ?
              AND closed_at IS NULL AND COALESCE(signal_kind, 'OPEN') = 'OPEN'
              AND COALESCE(remaining_quantity, filled_quantity) > 0
              AND status IN ('PAPER_EXECUTED', 'EXECUTED', 'PARTIAL', 'SUBMITTED')""", (user_id,)).fetchall()
        conn.commit()
    symbols = sorted({str(row["copy_symbol"]).removeprefix("DELTA:") for row in rows if row.get("copy_symbol")})
    if not symbols:
        return {"status": "NO_TRADES", "source": "DELTA_LIVE", "symbolsUpdated": 0, "updatedAt": None}

    quotes = {}
    for symbol in symbols:
        try:
            quotes[symbol] = prepare_copy_quote(symbol)
        except CopyPricingError:
            continue
    updated = persist_trade_ledger(
        user_id, "delta", None, [], [],
        marks={symbol: quote["price"] for symbol, quote in quotes.items()},
        contract_specs=quotes,
        mark_observed_at={symbol: quote["observed_at"] for symbol, quote in quotes.items()},
        mark_source="DELTA_PUBLIC_MARK",
    ) if quotes else set()
    if not updated:
        return {
            "status": "STALE",
            "source": "STORED",
            "symbolsUpdated": 0,
            "updatedAt": None,
            "message": "Live Delta prices are temporarily unavailable. Showing the latest saved marks.",
        }
    return {
        "status": "LIVE" if len(updated) == len(symbols) else "PARTIAL",
        "source": "DELTA_PUBLIC_MARK",
        "symbolsUpdated": len(updated),
        "updatedAt": max(quotes[symbol]["observed_at"] for symbol in updated).isoformat(),
    }


def trade_ledger_overview(user_id: str) -> dict[str, Any]:
    with get_db() as conn:
        positions = conn.execute("""SELECT * FROM broker_position_records WHERE user_id = ?
            ORDER BY CASE status WHEN 'OPEN' THEN 0 ELSE 1 END, last_synced_at DESC""", (user_id,)).fetchall()
        fills = conn.execute("""SELECT * FROM broker_trade_records WHERE user_id = ?
            ORDER BY executed_at DESC NULLS LAST, last_synced_at DESC LIMIT 500""", (user_id,)).fetchall()
        paper = conn.execute("""SELECT COALESCE(SUM(total_pnl), 0) AS total FROM copy_execution_events
            WHERE follower_user_id = ? AND execution_mode = 'PAPER' AND status = 'PAPER_EXECUTED'""", (user_id,)).fetchone()["total"]
        priced = conn.execute("""SELECT COUNT(*) AS count, MAX(last_synced_at) AS updated_at
            FROM copy_execution_events WHERE follower_user_id = ?
              AND status IN ('PAPER_EXECUTED', 'EXECUTED', 'PARTIAL')
              AND closed_at IS NULL AND COALESCE(signal_kind, 'OPEN') = 'OPEN'
              AND COALESCE(remaining_quantity, filled_quantity) > 0
              AND current_price IS NOT NULL AND current_price > 0""", (user_id,)).fetchone()
        broker_pnl = sum(_number(row["total_pnl"]) for row in positions if row["status"] == "OPEN")
        conn.commit()
    return {
        "positions": [dict(row) for row in positions],
        "fills": [dict(row) for row in fills],
        "summary": {
            "brokerPnl": broker_pnl,
            "paperCopyPnl": _number(paper),
            "totalPnl": broker_pnl + _number(paper),
            "openPositions": sum(row["status"] == "OPEN" for row in positions),
            "recordedFills": len(fills),
            "pricedCopies": int(priced["count"] or 0),
            "lastPriceUpdate": priced["updated_at"],
        },
    }
