"""Durable, idempotent automatic copying of broker-confirmed host fills."""
from __future__ import annotations

import asyncio
import json
import logging
import math
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_FLOOR, ROUND_CEILING
from uuid import uuid4, uuid5, NAMESPACE_URL

from app.services.time_utils import parse_iso_datetime
from app.broker import create_broker_client
from app.db.database import get_db, close_db
from app.services.user_service import load_delta_credentials

logger = logging.getLogger(__name__)
PENDING = ("AWAITING_APPROVAL", "QUEUED")
MONITOR_LOCK_ID = 719203451


def timestamp(value):
    if value is None:
        return None
    try:
        if isinstance(value, (int, float)) or str(value).isdigit():
            number = float(value)
            while number > 100_000_000_000:
                number /= 1000
            return datetime.fromtimestamp(number, timezone.utc)
        parsed = value if isinstance(value, datetime) else parse_iso_datetime(value)
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except (ValueError, TypeError, OverflowError, OSError):
        return None


def fresh_fill(trade, followed_at, now):
    created = timestamp(trade.get("created_at") or trade.get("fill_timestamp") or trade.get("exchange_timestamp") or trade.get("timestamp"))
    followed = timestamp(followed_at)
    return bool(created and followed and followed <= created <= now + timedelta(seconds=5) and now - created < timedelta(minutes=5))


def host_net_position(conn, host_id, symbol):
    """Net signed host contracts for a symbol before the fill currently being queued."""
    row = conn.execute(
        """SELECT COALESCE(SUM(CASE WHEN transaction_type = 'BUY' THEN filled_quantity ELSE -filled_quantity END), 0) AS position
           FROM host_trade_events WHERE host_user_id = ? AND trade_symbol = ?
           AND broker_order_id NOT LIKE ?""",
        (host_id, symbol, "subscriber-close-%"),
    ).fetchone()
    return float(row["position"] or 0)


def fill_intent(trade, side, host_position_before=None):
    """A position snapshot is authoritative even for non-reduce-only exits."""
    meta = trade.get("meta_data") or {}
    position = meta.get("new_position") or {}
    quantity = abs(float(trade.get("filled_quantity") or trade.get("quantity") or trade.get("size") or 0))
    direction = 1 if side == "BUY" else -1
    if not math.isfinite(quantity) or quantity <= 0:
        raise ValueError("Host fill quantity is invalid.")
    if position.get("size") is not None:
        after = float(position["size"])
        before = after - quantity * direction
        if not math.isfinite(after):
            raise ValueError("Host position size is invalid.")
        return ("REDUCE" if before * direction < 0 else "OPEN", before, after)
    if host_position_before and float(host_position_before) * direction < 0:
        before = float(host_position_before)
        return "REDUCE", before, before + quantity * direction
    if trade.get("reduce_only") or meta.get("reduce_only"):
        if host_position_before is not None and host_position_before != 0:
            before = float(host_position_before)
            after = before + quantity * direction
            if not math.isfinite(after):
                raise ValueError("Host position size is invalid.")
            return ("REDUCE" if before * direction < 0 else "OPEN", before, after)
        return "UNSIZED_REDUCTION", None, None
    return "OPEN", None, None


def client_order_tag(event):
    return "cp" + uuid5(NAMESPACE_URL, f"{event['id']}:{event.get('retrigger_count', 0)}").hex[:28]


def queue_signal(conn, event_id, host_id, follower, trade, symbol, side, price, host_position_before=None):
    now = datetime.now(timezone.utc)
    mode = conn.execute("SELECT trading_mode FROM app_users WHERE id = ?", (follower["follower_user_id"],)).fetchone()
    if not mode or mode["trading_mode"] != "COPY":
        return 0
    if not fresh_fill(trade, follower["updated_at"], now):
        return 0
    if trade.get("exchange") not in (None, "DELTA"):
        return 0
    from app.services.copy_trading_service import _trade_quantity
    host_quantity = _trade_quantity(trade)
    if not host_quantity:
        return 0
    inferred_before = host_position_before
    if inferred_before is None and (trade.get("reduce_only") or (trade.get("meta_data") or {}).get("reduce_only")):
        inferred_before = host_net_position(conn, host_id, symbol)
    kind, before, after = fill_intent(trade, side, host_position_before=inferred_before)
    if not follower["copy_enabled"] and kind != "REDUCE":
        return 0
    if kind == "UNSIZED_REDUCTION":
        return 0
    if not math.isfinite(price) or price <= 0:
        return 0
    created = timestamp(trade.get("created_at") or trade.get("fill_timestamp") or trade.get("exchange_timestamp") or trade.get("timestamp"))
    result = conn.execute(
        """INSERT INTO copy_execution_events
        (id, host_trade_event_id, follower_user_id, host_user_id, copy_symbol, transaction_type,
         requested_quantity, order_type, limit_price, status, status_reason, execution_mode,
         copy_mode, settings_version, expires_at, signal_kind, host_position_before, host_position_after, signal_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'LIMIT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (host_trade_event_id, follower_user_id) DO NOTHING""",
        (str(uuid4()), event_id, follower["follower_user_id"], host_id, symbol, side,
         host_quantity if follower.get("match_host_quantity") else follower["copy_quantity"], price,
         "QUEUED" if follower["copy_mode"] == "AUTO" else "AWAITING_APPROVAL",
         "New host fill. Automatic copy queued." if follower["copy_mode"] == "AUTO" else "New host fill. Review and approve to copy.",
         follower["execution_mode"], follower["copy_mode"], follower["settings_version"], created + timedelta(minutes=5), kind, before, after, created),
    )
    return int(result.rowcount > 0)


def follower_overview(user_id):
    with get_db() as conn:
        conn.execute("""UPDATE copy_execution_events SET status = 'EXPIRED', status_reason = 'Approval window expired.'
                        WHERE follower_user_id = ? AND status IN ('AWAITING_APPROVAL', 'QUEUED') AND expires_at <= CURRENT_TIMESTAMP""", (user_id,))
        hosts = conn.execute("""SELECT fr.host_user_id, hp.username, hp.display_name, fr.copy_mode, fr.execution_mode,
            fr.copy_enabled, fr.copy_quantity, fr.match_host_quantity, fr.max_daily_orders, fr.max_slippage_pct
            FROM follow_relationships fr JOIN host_profiles hp ON hp.user_id = fr.host_user_id
            WHERE fr.follower_user_id = ? AND fr.status = 'ACTIVE' ORDER BY hp.display_name""", (user_id,)).fetchall()
        events = conn.execute("""SELECT ce.id, ce.host_user_id, hp.display_name AS host_name, ce.copy_symbol,
            ce.transaction_type, ce.requested_quantity, ce.limit_price, ce.status, ce.status_reason,
            ce.follower_order_id, ce.execution_mode, ce.copy_mode, ce.created_at, ce.expires_at, ce.seen_at, ce.retrigger_count,
            ce.filled_quantity, ce.execution_price, ce.current_price, ce.realized_pnl, ce.unrealized_pnl,
            ce.fees, ce.total_pnl, ce.currency, ce.executed_at, ce.closed_at, ce.last_synced_at, ce.price_source,
            ce.contract_value, ce.remaining_quantity, ce.signal_kind
            FROM copy_execution_events ce LEFT JOIN host_profiles hp ON hp.user_id = ce.host_user_id
            WHERE ce.follower_user_id = ? ORDER BY ce.created_at DESC LIMIT 200""", (user_id,)).fetchall()
        pending = conn.execute("""SELECT COUNT(*) AS count FROM copy_execution_events
            WHERE follower_user_id = ? AND status = 'AWAITING_APPROVAL'""", (user_id,)).fetchone()["count"]
        conn.commit()
    return {"hosts": [dict(row) for row in hosts], "events": [dict(row) for row in events], "pending": pending,
            "liveBrokerConnected": bool(load_delta_credentials(user_id)), "monitorIntervalSeconds": 10}


def update_settings(user_id, host_id, values):
    with get_db() as conn:
        mode = conn.execute("SELECT trading_mode FROM app_users WHERE id = ?", (user_id,)).fetchone()
        if not mode or mode["trading_mode"] != "COPY":
            raise ValueError("Select Copy Trading in Account Settings first.")
    if values["execution_mode"] == "LIVE" and not load_delta_credentials(user_id):
        raise ValueError("Connect your own Delta account before enabling live copying.")
    with get_db() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(?))", ("copy:" + user_id,))
        exposure = conn.execute("""SELECT id FROM copy_execution_events WHERE follower_user_id = ? AND host_user_id = ?
            AND execution_mode <> ? AND (status IN ('SUBMITTING', 'SUBMITTED', 'UNKNOWN') OR
            (signal_kind = 'OPEN' AND COALESCE(remaining_quantity, filled_quantity) > 0 AND closed_at IS NULL)) LIMIT 1""",
            (user_id, host_id, values["execution_mode"])).fetchone()
        if exposure:
            raise ValueError("Close existing copies and reconcile outstanding orders before changing execution account.")
        row = conn.execute("""UPDATE follow_relationships SET copy_mode = ?, execution_mode = ?, copy_enabled = ?,
            copy_quantity = ?, match_host_quantity = COALESCE(?, match_host_quantity), max_daily_orders = ?, max_slippage_pct = ?, settings_version = settings_version + 1,
            updated_at = CURRENT_TIMESTAMP WHERE follower_user_id = ? AND host_user_id = ? AND status = 'ACTIVE'
            RETURNING id""", (values["copy_mode"], values["execution_mode"], values["copy_enabled"], values["copy_quantity"], values.get("match_host_quantity"),
            values["max_daily_orders"], values["max_slippage_pct"], user_id, host_id)).fetchone()
        if not row:
            raise ValueError("Follow this host before configuring copying.")
        conn.execute("""UPDATE copy_execution_events SET status = 'SKIPPED', status_reason = 'Copy settings changed; applies to new signals.'
            WHERE follower_user_id = ? AND host_user_id = ? AND status IN ('AWAITING_APPROVAL', 'QUEUED')""", (user_id, host_id))
        conn.commit()


def pause_all(user_id):
    with get_db() as conn:
        conn.execute("""UPDATE follow_relationships SET copy_enabled = FALSE, settings_version = settings_version + 1,
            updated_at = CURRENT_TIMESTAMP WHERE follower_user_id = ?""", (user_id,))
        conn.execute("""UPDATE copy_execution_events SET status = 'SKIPPED', status_reason = 'All copying paused.'
            WHERE follower_user_id = ? AND status IN ('AWAITING_APPROVAL', 'QUEUED')""", (user_id,))
        conn.commit()


def bounded_price(reference, slippage, side, tick):
    if not all(math.isfinite(float(value)) and float(value) > 0 for value in (reference, tick)):
        raise ValueError("Missing valid price or tick size.")
    boundary = Decimal(str(reference)) * (1 + Decimal(str(slippage)) / 100 * (1 if side == "BUY" else -1))
    step = Decimal(str(tick))
    return float((boundary / step).to_integral_value(rounding=ROUND_FLOOR if side == "BUY" else ROUND_CEILING) * step)


def subscriber_close_copy(user_id, open_event_id, quantity=None):
    """Close an owned copied lot without waiting for a new host fill."""
    with get_db() as conn:
        lot = conn.execute(
            "SELECT * FROM copy_execution_events WHERE id = ? AND follower_user_id = ? FOR UPDATE",
            (open_event_id, user_id),
        ).fetchone()
        if not lot:
            raise ValueError("Copied trade not found.")
        if lot["signal_kind"] != "OPEN" or lot["closed_at"] is not None:
            raise ValueError("Only open copied positions can be closed.")
        if lot["status"] not in ("PAPER_EXECUTED", "EXECUTED", "PARTIAL"):
            raise ValueError("This copy is not in a closable state.")
        open_qty = float(lot["remaining_quantity"] if lot["remaining_quantity"] is not None else lot["filled_quantity"] or 0)
        if open_qty <= 0:
            raise ValueError("No remaining quantity to close.")
        qty = min(open_qty, float(quantity or open_qty))
        if qty <= 0:
            raise ValueError("Close quantity must be positive.")
        close_side = "SELL" if lot["transaction_type"] == "BUY" else "BUY"
        from app.services.copy_pricing import prepare_copy_quote
        credentials = load_delta_credentials(user_id) if lot["execution_mode"] == "LIVE" else None
        reference = float(prepare_copy_quote(lot["copy_symbol"], credentials=credentials)["price"])
        if not math.isfinite(reference) or reference <= 0:
            raise ValueError("Copied entry price is missing; refresh marks before closing.")
        host_event_id = str(uuid4())
        close_event_id = str(uuid4())
        now = datetime.now(timezone.utc)
        conn.execute(
            """INSERT INTO host_trade_events
            (id, host_user_id, broker, broker_order_id, trade_symbol, transaction_type,
             quantity, average_price, product, order_type, filled_quantity, raw_payload)
            VALUES (?, ?, 'DELTA_EXCHANGE', ?, ?, ?, ?, ?, 'NRML', 'LIMIT', ?, ?)""",
            (
                host_event_id,
                lot["host_user_id"],
                f"subscriber-close-{close_event_id}",
                lot["copy_symbol"],
                close_side,
                int(qty),
                reference,
                int(qty),
                json.dumps({"source": "subscriber_close", "open_event_id": open_event_id}),
            ),
        )
        rule = conn.execute("SELECT * FROM follow_relationships WHERE follower_user_id = ? AND host_user_id = ?",
                            (user_id, lot["host_user_id"])).fetchone()
        allocations = json.dumps([{"id": open_event_id, "quantity": qty}])
        conn.execute(
            """INSERT INTO copy_execution_events
            (id, host_trade_event_id, follower_user_id, host_user_id, copy_symbol, transaction_type,
             requested_quantity, order_type, limit_price, status, status_reason, execution_mode,
             copy_mode, settings_version, expires_at, signal_kind, close_allocations, signal_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'LIMIT', ?, 'QUEUED', ?, ?, ?, ?, ?, 'REDUCE', ?, ?)""",
            (
                close_event_id,
                host_event_id,
                user_id,
                lot["host_user_id"],
                lot["copy_symbol"],
                close_side,
                qty,
                reference,
                "Subscriber-initiated close.",
                lot["execution_mode"],
                rule["copy_mode"] if rule else lot["copy_mode"],
                rule["settings_version"] if rule else lot["settings_version"],
                now + timedelta(minutes=5),
                allocations,
                now,
            ),
        )
        conn.commit()
    result = execute_signal(user_id, close_event_id, automatic=True)
    result["closeEventId"] = close_event_id
    return result


def assert_current_rule(conn, event):
    rule = conn.execute("""SELECT * FROM follow_relationships WHERE follower_user_id = ? AND host_user_id = ? FOR UPDATE""",
                        (event["follower_user_id"], event["host_user_id"])).fetchone()
    if not rule or (not rule["copy_enabled"] and event["signal_kind"] != "REDUCE") or rule["status"] != "ACTIVE" or rule["settings_version"] != event["settings_version"] or rule["execution_mode"] != event["execution_mode"]:
        raise ValueError("Copy settings changed or copying was paused while preparing this trade.")
    if timestamp(event["expires_at"]) <= datetime.now(timezone.utc):
        raise ValueError("Signal expired while preparing the trade.")


def execute_signal(user_id, event_id, *, automatic=False, skip=False):
    """Atomically claim once, then submit. An uncertain broker response is never retried."""
    expected = "QUEUED" if automatic else "AWAITING_APPROVAL"
    with get_db() as conn:
        # Serialize daily limit claims across this follower's hosts and workers.
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(?))", ("copy:" + user_id,))
        event = conn.execute("SELECT * FROM copy_execution_events WHERE id = ? AND follower_user_id = ? FOR UPDATE", (event_id, user_id)).fetchone()
        if not event:
            raise ValueError("Trade notification not found.")
        if event["status"] != expected:
            conn.commit()
            return {"status": event["status"]}
        rule = conn.execute("SELECT * FROM follow_relationships WHERE follower_user_id = ? AND host_user_id = ? FOR UPDATE", (user_id, event["host_user_id"])).fetchone()
        mode = conn.execute("SELECT trading_mode FROM app_users WHERE id = ?", (user_id,)).fetchone()
        reason = None
        if not mode or mode["trading_mode"] != "COPY":
            reason = "Select Copy Trading in Account Settings first."
        elif skip:
            reason = "Skipped by follower."
        elif not rule or rule["status"] != "ACTIVE" or (not rule["copy_enabled"] and event["signal_kind"] != "REDUCE"):
            reason = "Copying is paused or host is no longer followed."
        elif rule["settings_version"] != event["settings_version"] or rule["copy_mode"] != event["copy_mode"] or rule["execution_mode"] != event["execution_mode"]:
            reason = "Settings changed after this signal."
        elif not timestamp(event["expires_at"]) or timestamp(event["expires_at"]) <= datetime.now(timezone.utc):
            reason = "Trade notification expired."
        if not reason:
            unsettled = conn.execute("""SELECT id FROM copy_execution_events WHERE follower_user_id = ?
                AND copy_symbol = ? AND execution_mode = ? AND status IN ('SUBMITTING', 'SUBMITTED', 'UNKNOWN') LIMIT 1""",
                (user_id, event["copy_symbol"], event["execution_mode"])).fetchone()
            if unsettled:
                conn.commit()
                return {"status": expected}
        allocations = []
        if not reason and event["signal_kind"] == "REDUCE":
            preset = json.loads(event["close_allocations"] or "[]")
            if preset:
                allocations = []
                for item in preset:
                    lot = conn.execute("""SELECT * FROM copy_execution_events WHERE id = ? AND follower_user_id = ?
                        AND signal_kind = 'OPEN' AND host_user_id = ? AND copy_symbol = ? AND execution_mode = ?
                        AND transaction_type <> ? FOR UPDATE""", (item["id"], user_id, event["host_user_id"],
                        event["copy_symbol"], event["execution_mode"], event["transaction_type"])).fetchone()
                    available = float(lot["remaining_quantity"] or 0) if lot and lot["closed_at"] is None else 0
                    if available > 0:
                        allocations.append({"id": item["id"], "quantity": min(available, float(item["quantity"]))})
                quantity = sum(item["quantity"] for item in allocations)
                if quantity <= 0:
                    reason = "No matching copied contracts to reduce; unrelated positions were not touched."
                else:
                    conn.execute("UPDATE copy_execution_events SET requested_quantity = ?, close_allocations = ? WHERE id = ?",
                                 (quantity, json.dumps(allocations), event_id))
                    event = {**event, "requested_quantity": quantity, "close_allocations": json.dumps(allocations)}
            else:
                lots = conn.execute("""SELECT * FROM copy_execution_events WHERE follower_user_id = ? AND host_user_id = ?
                    AND execution_mode = ? AND copy_symbol = ? AND signal_kind = 'OPEN' AND transaction_type <> ?
                    AND closed_at IS NULL AND status IN ('PAPER_EXECUTED', 'EXECUTED', 'PARTIAL')
                    AND COALESCE(remaining_quantity, filled_quantity) > 0 ORDER BY executed_at, id FOR UPDATE""",
                    (user_id, event["host_user_id"], event["execution_mode"], event["copy_symbol"], event["transaction_type"])).fetchall()
                before, after = float(event["host_position_before"] or 0), float(event["host_position_after"] or 0)
                fraction = min(1, abs(after - before) / abs(before)) if before else 0
                remaining = sum(float(lot["remaining_quantity"] if lot["remaining_quantity"] is not None else lot["filled_quantity"]) for lot in lots)
                quantity = math.floor(remaining * fraction + 1e-9)
                if quantity <= 0:
                    reason = "No matching copied contracts to reduce; unrelated positions were not touched."
                else:
                    available = quantity
                    for lot in lots:
                        used = min(available, float(lot["remaining_quantity"] if lot["remaining_quantity"] is not None else lot["filled_quantity"]))
                        if used:
                            allocations.append({"id": lot["id"], "quantity": used})
                        available -= used
                    conn.execute("UPDATE copy_execution_events SET requested_quantity = ?, close_allocations = ? WHERE id = ?",
                                 (quantity, json.dumps(allocations), event_id))
                    event = {**event, "requested_quantity": quantity, "close_allocations": json.dumps(allocations)}
        if not reason and event["signal_kind"] == "OPEN":
            count = conn.execute("""SELECT COUNT(*) AS count FROM copy_execution_events WHERE follower_user_id = ?
                AND host_user_id = ? AND execution_mode = ? AND signal_kind = 'OPEN' AND updated_at::timestamptz >= date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                AND status IN ('SUBMITTING', 'SUBMITTED', 'UNKNOWN', 'EXECUTED', 'PARTIAL', 'CANCELLED', 'PAPER_EXECUTED')""",
                (user_id, event["host_user_id"], event["execution_mode"])).fetchone()["count"]
            count += conn.execute("""SELECT COUNT(*) AS count FROM copy_retrigger_history
                WHERE previous_payload::jsonb->>'follower_user_id' = ?
                AND previous_payload::jsonb->>'host_user_id' = ?
                AND previous_payload::jsonb->>'execution_mode' = ?
                AND previous_payload::jsonb->>'status' = 'CANCELLED'
                AND (previous_payload::jsonb->>'updated_at')::timestamptz >= date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'""",
                (user_id, event["host_user_id"], event["execution_mode"])).fetchone()["count"]
            if count >= rule["max_daily_orders"]:
                reason = "Daily order limit reached for this host."
        state = "SKIPPED" if reason else "SUBMITTING"
        conn.execute("UPDATE copy_execution_events SET status = ?, status_reason = ?, client_order_id = ?, updated_at = CURRENT_TIMESTAMP, seen_at = CURRENT_TIMESTAMP WHERE id = ?",
                     (state, reason or "Preparing execution.", client_order_tag(event), event_id))
        conn.commit()
    if reason:
        return {"status": state}
    pricing = None
    if event["execution_mode"] == "PAPER":
        try:
            from app.services.copy_pricing import prepare_copy_quote
            pricing = prepare_copy_quote(event["copy_symbol"])
            reference = float(event["limit_price"])
            adverse = (pricing["price"] - reference) * (1 if event["transaction_type"] == "BUY" else -1)
            if adverse > reference * float(rule["max_slippage_pct"]) / 100:
                raise ValueError("Current market price exceeds the subscriber's slippage limit.")
            if timestamp(event["expires_at"]) <= datetime.now(timezone.utc):
                raise ValueError("Signal expired while fetching the current market price.")
            state, reason, order_id = "PAPER_EXECUTED", "Simulated at a fresh Delta market quote. No broker order placed; fees and funding are excluded.", None
        except Exception as exc:
            state, reason, order_id = "FAILED", str(exc) if isinstance(exc, ValueError) else "Fresh Delta quote unavailable. No paper execution was fabricated.", None
    else:
        submitted = False
        try:
            credentials = load_delta_credentials(user_id)
            if not credentials:
                raise ValueError("Follower Delta account is not connected.")
            if credentials.get("base_url"):
                host_credentials = load_delta_credentials(event["host_user_id"]) or {}
                if host_credentials.get("base_url") != credentials["base_url"]:
                    raise ValueError("Host and subscriber must use the same Delta environment.")
            broker = create_broker_client("", broker="delta", credentials=credentials)
            from app.services.copy_pricing import prepare_copy_quote
            pricing = prepare_copy_quote(event["copy_symbol"], credentials=credentials)
            from app.services.order_flow import place_order_with_risk
            symbol = "DELTA:" + event["copy_symbol"].removeprefix("DELTA:")
            price = bounded_price(event["limit_price"], rule["max_slippage_pct"], event["transaction_type"], pricing["tick_size"])
            raw = broker.positions()
            positions = raw.get("net", []) if isinstance(raw, dict) else raw
            position = next((item for item in positions if (item.get("tradingsymbol") or item.get("product_symbol")) == event["copy_symbol"].removeprefix("DELTA:")), {})
            size = float(position.get("quantity") or position.get("size") or 0)
            if event["signal_kind"] == "REDUCE":
                if size * (1 if event["transaction_type"] == "BUY" else -1) >= 0 or abs(size) < event["requested_quantity"]:
                    raise ValueError("Broker position differs from copied contracts. Reconcile the account before reducing it.")
            elif size * (1 if event["transaction_type"] == "BUY" else -1) < 0:
                raise ValueError("An opposite position already exists on this broker. Copy entry was blocked to avoid netting unrelated trades.")
            if timestamp(event["expires_at"]) <= datetime.now(timezone.utc):
                raise ValueError("Signal expired while preparing the order.")
            # Persist a claim before the external write. Timeout/crash must not resend.
            with get_db() as conn:
                assert_current_rule(conn, event)
                if load_delta_credentials(user_id) != credentials:
                    raise ValueError("Broker connection changed while preparing this trade.")
                submitted = True
                order_id, _ = place_order_with_risk(broker, "copy:" + user_id, symbol=symbol,
                    transaction_type=event["transaction_type"], quantity=event["requested_quantity"],
                    product="NRML", order_type="LIMIT", price=price, validity=broker.VALIDITY_IOC,
                    tag=client_order_tag(event), reduce_only=event["signal_kind"] == "REDUCE",
                    skip_risk=event["signal_kind"] == "REDUCE")
                conn.commit()
            if not order_id:
                raise RuntimeError("Broker returned no order identifier.")
            state, reason = "SUBMITTED", "Limit IOC order submitted. Check the broker for filled quantity."
        except ValueError as exc:
            state, reason, order_id = ("UNKNOWN" if submitted else "FAILED"), str(exc), None
        except Exception:
            state = "UNKNOWN" if submitted else "FAILED"
            reason = "Broker response uncertain. Check broker orders; this copy will not be resubmitted." if submitted else "Unable to prepare the copy. Check your broker connection."
            order_id = None
    with get_db() as conn:
        if state == "PAPER_EXECUTED":
            try:
                assert_current_rule(conn, event)
            except ValueError as exc:
                state, reason = "SKIPPED", str(exc)
        conn.execute("UPDATE copy_execution_events SET status = ?, status_reason = ?, follower_order_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'SUBMITTING'",
                     (state, reason, order_id, event_id))
        if pricing:
            conn.execute("UPDATE copy_execution_events SET contract_value = ?, currency = ? WHERE id = ?",
                         (pricing["contract_value"], pricing["currency"], event_id))
        if state == "PAPER_EXECUTED":
            conn.execute("""UPDATE copy_execution_events SET filled_quantity = requested_quantity,
                execution_price = ?, current_price = ?, contract_value = ?, currency = ?,
                remaining_quantity = CASE WHEN signal_kind = 'OPEN' THEN requested_quantity ELSE 0 END, realized_pnl = 0,
                unrealized_pnl = 0, fees = 0, total_pnl = 0, executed_at = CURRENT_TIMESTAMP,
                price_source = 'DELTA_PUBLIC_MARK', last_synced_at = CURRENT_TIMESTAMP WHERE id = ?""",
                (pricing["price"], pricing["price"], pricing["contract_value"], pricing["currency"], event_id))
            apply_reduction(conn, event_id)
        conn.commit()
    return {"status": state, "orderId": order_id}


def apply_reduction(conn, event_id):
    """Allocate confirmed exits to owned opening lots once, in the same transaction."""
    event = conn.execute("SELECT * FROM copy_execution_events WHERE id = ? FOR UPDATE", (event_id,)).fetchone()
    if event["signal_kind"] != "REDUCE" or event["close_applied"] or float(event["filled_quantity"] or 0) <= 0:
        return
    remaining = float(event["filled_quantity"])
    allocations = json.loads(event["close_allocations"] or "[]")
    for allocation in allocations:
        lot = conn.execute("SELECT * FROM copy_execution_events WHERE id = ? AND follower_user_id = ? FOR UPDATE",
                           (allocation["id"], event["follower_user_id"])).fetchone()
        if not lot or lot["contract_value"] is None or not lot["execution_price"]:
            raise ValueError("Copied lot is missing contract accounting data; reconciliation is required.")
        open_quantity = float(lot["remaining_quantity"] if lot["remaining_quantity"] is not None else lot["filled_quantity"])
        quantity = min(remaining, float(allocation["quantity"]), open_quantity)
        if quantity <= 0:
            continue
        direction = 1 if lot["transaction_type"] == "BUY" else -1
        realized = float(lot["realized_pnl"]) + (float(event["execution_price"]) - float(lot["execution_price"])) * quantity * float(lot["contract_value"]) * direction
        rest = max(0, open_quantity - quantity)
        unrealized = (float(event["execution_price"]) - float(lot["execution_price"])) * rest * float(lot["contract_value"]) * direction
        fees = float(lot["fees"]) + float(event["fees"]) * quantity / float(event["filled_quantity"])
        conn.execute("""UPDATE copy_execution_events SET remaining_quantity = ?, realized_pnl = ?, unrealized_pnl = ?,
            fees = ?, total_pnl = ?, current_price = ?, closed_at = CASE WHEN ? = 0 THEN CURRENT_TIMESTAMP ELSE NULL END,
            last_synced_at = CURRENT_TIMESTAMP WHERE id = ?""",
            (rest, realized, unrealized, fees, realized + unrealized - fees, event["execution_price"], rest, lot["id"]))
        remaining -= quantity
    if remaining > 1e-8:
        raise ValueError("Exit exceeds its allocated copied quantity; reconciliation is required.")
    conn.execute("""UPDATE copy_execution_events SET close_applied = TRUE, remaining_quantity = 0,
        realized_pnl = 0, unrealized_pnl = 0, total_pnl = 0, closed_at = CURRENT_TIMESTAMP WHERE id = ?""", (event_id,))


def reconcile_submissions():
    with get_db() as conn:
        events = conn.execute("SELECT * FROM copy_execution_events WHERE status IN ('SUBMITTED', 'UNKNOWN') ORDER BY updated_at LIMIT 100").fetchall()
        conn.commit()
    for event in events:
        try:
            credentials = load_delta_credentials(event["follower_user_id"])
            if not credentials:
                continue
            broker = create_broker_client("", broker="delta", credentials=credentials)
            history = broker.order_history(event["follower_order_id"]) if event["follower_order_id"] else [broker.order_by_client_id(event["client_order_id"] or client_order_tag(event))]
            if not history:
                continue
            order = history[-1]
            filled = float(order.get("filled_quantity") or 0)
            state = str(order.get("status") or "").upper()
            if filled >= event["requested_quantity"]:
                status = "EXECUTED"
            elif state in ("CANCELLED", "CANCELED", "CLOSED", "REJECTED", "COMPLETE"):
                status = "PARTIAL" if filled else "CANCELLED"
            else:
                continue
            average = float(order.get("average_price") or order.get("average_fill_price") or 0)
            if filled and average <= 0:
                continue
            fees = next((float(order[key]) for key in ("paid_commission", "fee", "fees", "commission_amount") if order.get(key) is not None), 0)
            with get_db() as conn:
                conn.execute("""UPDATE copy_execution_events SET status = ?, status_reason = ?, filled_quantity = ?,
                    remaining_quantity = CASE WHEN signal_kind = 'OPEN' THEN ? ELSE 0 END,
                    follower_order_id = COALESCE(follower_order_id, ?),
                    execution_price = CASE WHEN ? > 0 THEN ? ELSE execution_price END,
                    current_price = CASE WHEN ? > 0 THEN ? ELSE current_price END, fees = ?,
                    total_pnl = realized_pnl + unrealized_pnl - ?, executed_at = COALESCE(executed_at, CURRENT_TIMESTAMP),
                    broker_payload = ?, price_source = 'BROKER_FILL', last_synced_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ? AND status IN ('SUBMITTED', 'UNKNOWN')""",
                    (status, f"Broker confirmed {filled:g} of {event['requested_quantity']} contracts filled.", filled,
                     filled, str(order.get("order_id") or order.get("id") or event["follower_order_id"] or ""),
                     average, average, average, average, fees, fees, json.dumps(order, default=str), event["id"]))
                apply_reduction(conn, event["id"])
                conn.commit()
        except Exception:
            logger.warning("Copy order reconciliation unavailable; will retry next cycle.")


def monitor_once():
    from app.services.copy_trading_service import sync_host_trades
    locked = False
    try:
        with get_db() as conn:
            locked = conn.execute("SELECT pg_try_advisory_lock(?) AS locked", (MONITOR_LOCK_ID,)).fetchone()["locked"]
            conn.commit()
            if not locked:
                return
            hosts = conn.execute("""SELECT DISTINCT fr.host_user_id FROM follow_relationships fr
                JOIN app_users u ON u.id = fr.host_user_id
                WHERE fr.status = 'ACTIVE' AND u.role = 'host'""").fetchall()
            conn.commit()
        for host in hosts:
            try:
                credentials = load_delta_credentials(host["host_user_id"])
                if not credentials:
                    continue
                broker = create_broker_client("", broker="delta", credentials=credentials)
                sync_host_trades(broker.trades(), host_user_id=host["host_user_id"], capture_snapshot=False)
            except Exception:
                logger.warning("Host copy monitor could not refresh a broker; will retry next cycle.")
        with get_db() as conn:
            # Crashed submissions are surfaced for reconciliation, never replayed.
            conn.execute("""UPDATE copy_execution_events SET status = 'UNKNOWN', status_reason = 'Submission interrupted. Check broker orders before taking further action.'
                WHERE status = 'SUBMITTING' AND updated_at::timestamptz < CURRENT_TIMESTAMP - INTERVAL '5 minutes'""")
            queued = conn.execute("SELECT id, follower_user_id FROM copy_execution_events WHERE status = 'QUEUED' ORDER BY signal_at NULLS LAST, created_at, id LIMIT 100").fetchall()
            conn.commit()
        reconcile_submissions()
        for event in queued:
            try:
                execute_signal(event["follower_user_id"], event["id"], automatic=True)
            except Exception:
                logger.warning("Copy queue item could not be processed.")
        reconcile_submissions()
        with get_db() as conn:
            followers = conn.execute("""SELECT DISTINCT follower_user_id FROM copy_execution_events
                WHERE status IN ('PAPER_EXECUTED', 'EXECUTED', 'PARTIAL') AND closed_at IS NULL
                ORDER BY follower_user_id LIMIT 100""").fetchall()
            conn.commit()
        from app.services.trade_ledger_service import refresh_copy_marks
        for follower in followers:
            try:
                refresh_copy_marks(follower["follower_user_id"])
            except Exception:
                logger.warning("Copy marks unavailable; retaining the last timestamped market value.")
    finally:
        if locked:
            with get_db() as conn:
                conn.execute("SELECT pg_advisory_unlock(?)", (MONITOR_LOCK_ID,))
                conn.commit()
        close_db()


async def monitor_loop():
    while True:
        try:
            await asyncio.to_thread(monitor_once)
        except Exception:
            logger.warning("Copy monitor unavailable; retrying in 10 seconds.")
        await asyncio.sleep(10)


def refresh_host_performance_once():
    """Broker reporting is independent of the time-sensitive execution worker."""
    from app.services.host_performance_service import sync_host_performance
    locked = False
    try:
        with get_db() as conn:
            locked = conn.execute("SELECT pg_try_advisory_lock(719203452) AS locked").fetchone()["locked"]
            conn.commit()
            if not locked:
                return
            hosts = conn.execute("""SELECT DISTINCT u.id FROM app_users u
                JOIN linked_brokers lb ON lb.user_id = u.id
                LEFT JOIN host_performance_summary ps ON ps.host_user_id = u.id
                WHERE u.role = 'host' AND lb.status = 'CONNECTED' AND lb.broker IN ('DELTA_EXCHANGE', 'delta')
                AND (ps.last_synced_at IS NULL OR ps.last_synced_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes')
                ORDER BY u.id""").fetchall()
            conn.commit()
        for host in hosts:
            try:
                credentials = load_delta_credentials(host["id"])
                if not credentials:
                    continue
                broker = create_broker_client("", broker="delta", credentials=credentials)
                sync_host_performance(host["id"], trades=broker.trades(), positions=broker.positions(),
                                      margins=broker.margins(), wallet_transactions=broker.wallet_transactions())
            except Exception:
                logger.warning("Host broker reporting unavailable; preserving last successful report and timestamp.")
    finally:
        if locked:
            with get_db() as conn:
                conn.execute("SELECT pg_advisory_unlock(719203452)")
                conn.commit()
        close_db()


async def performance_monitor_loop():
    while True:
        try:
            await asyncio.to_thread(refresh_host_performance_once)
        except Exception:
            logger.warning("Performance reporting worker unavailable; retrying in 60 seconds.")
        await asyncio.sleep(60)
