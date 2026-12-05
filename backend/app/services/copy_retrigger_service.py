"""Reopen missed copy opportunities without replaying successful executions."""
import json
import math
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.db.database import get_db
from app.services.follower_copy_service import timestamp


def retrigger_copy(host_id, request_id, broker, *, trade_id=None, symbol=None, side=None):
    from app.routers.social import _open_positions
    with get_db() as conn:
        # Also serializes requests arriving from different host dashboard controls.
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(?))", ("retrigger:" + host_id,))
        previous = conn.execute("SELECT * FROM copy_retrigger_requests WHERE request_id = ?", (request_id,)).fetchone()
        if previous:
            if previous["host_user_id"] != host_id:
                raise ValueError("This request does not belong to your account.")
            conn.commit()
            return json.loads(previous["result_payload"])
        if trade_id:
            trade = conn.execute("SELECT * FROM host_trade_events WHERE id = ? AND host_user_id = ?", (trade_id, host_id)).fetchone()
        else:
            trade = conn.execute("""SELECT * FROM host_trade_events WHERE host_user_id = ? AND trade_symbol = ?
                AND transaction_type = ? ORDER BY detected_at DESC, id DESC LIMIT 1""", (host_id, symbol, side)).fetchone()
        if not trade:
            raise ValueError("No matching published fill. Sync host trades first.")
        if trade["broker"] != "DELTA_EXCHANGE" or broker.broker_name != "delta":
            raise ValueError("Retriggering is currently available for Delta positions.")
        raw = json.loads(trade["raw_payload"] or "{}")
        from app.services.follower_copy_service import fill_intent
        intent, _, _ = fill_intent({**raw, "quantity": trade["quantity"]}, trade["transaction_type"])
        if intent != "OPEN":
            raise ValueError("Closing fills cannot be retriggered.")
        symbol, side = trade["trade_symbol"], trade["transaction_type"]
        # Never use the cached dashboard position to authorize a fresh opportunity.
        positions = _open_positions(broker.positions())
        if not any(p["symbol"].removeprefix("DELTA:") == symbol.removeprefix("DELTA:") and p["side"] == side for p in positions):
            raise ValueError("This host position is no longer open in the same direction.")
        key = "DELTA:" + symbol.removeprefix("DELTA:")
        quote = broker.quote([key]).get(key, {})
        price = float(quote.get("last_price") or 0)
        if not math.isfinite(price) or price <= 0:
            raise ValueError("A current market price is required to retrigger copying.")
        now = datetime.now(timezone.utc)
        expires = now + timedelta(minutes=5)
        result = {"notified": 0, "excluded": 0, "referencePrice": price, "expiresAt": expires.isoformat()}
        conn.execute("INSERT INTO copy_retrigger_requests (request_id, host_user_id, host_trade_event_id, result_payload) VALUES (?, ?, ?, '{}')", (request_id, host_id, trade["id"]))
        followers = conn.execute("SELECT * FROM follow_relationships WHERE host_user_id = ? AND status = 'ACTIVE' AND copy_enabled = TRUE ORDER BY follower_user_id", (host_id,)).fetchall()
        for follower in followers:
            quantity = trade["filled_quantity"] if follower.get("match_host_quantity") else follower["copy_quantity"]
            status = "QUEUED" if follower["copy_mode"] == "AUTO" else "AWAITING_APPROVAL"
            reason = "Host refreshed this opportunity. Automatic copy queued." if status == "QUEUED" else "Host refreshed this opportunity. Approval required."
            event = conn.execute("SELECT * FROM copy_execution_events WHERE host_trade_event_id = ? AND follower_user_id = ? FOR UPDATE", (trade["id"], follower["follower_user_id"])).fetchone()
            if event:
                expired = timestamp(event["expires_at"]) and timestamp(event["expires_at"]) <= now
                eligible = event["status"] in ("SKIPPED", "EXPIRED", "FAILED", "CANCELLED") or (event["status"] in ("AWAITING_APPROVAL", "QUEUED") and expired)
                if not eligible or (event["follower_order_id"] and event["status"] != "CANCELLED"):
                    result["excluded"] += 1
                    continue
                conn.execute("INSERT INTO copy_retrigger_history (id, request_id, copy_event_id, previous_payload) VALUES (?, ?, ?, ?)", (str(uuid4()), request_id, event["id"], json.dumps(dict(event), default=str)))
                conn.execute("""UPDATE copy_execution_events SET status = ?, status_reason = ?,
                    requested_quantity = ?, limit_price = ?, execution_mode = ?, copy_mode = ?, settings_version = ?,
                    expires_at = ?, seen_at = NULL, follower_order_id = NULL, retrigger_count = retrigger_count + 1,
                    created_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?""",
                    (status, reason, quantity, price, follower["execution_mode"], follower["copy_mode"], follower["settings_version"], expires, event["id"]))
            else:
                inserted = conn.execute("""INSERT INTO copy_execution_events (id, host_trade_event_id, follower_user_id, host_user_id,
                    copy_symbol, transaction_type, requested_quantity, order_type, limit_price, status, status_reason,
                    execution_mode, copy_mode, settings_version, expires_at, retrigger_count)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'LIMIT', ?, ?, ?, ?, ?, ?, ?, 1)
                    ON CONFLICT (host_trade_event_id, follower_user_id) DO NOTHING""",
                    (str(uuid4()), trade["id"], follower["follower_user_id"], host_id, symbol, side, quantity, price,
                     status, reason, follower["execution_mode"], follower["copy_mode"], follower["settings_version"], expires))
                if not inserted.rowcount:
                    result["excluded"] += 1
                    continue
            result["notified"] += 1
        conn.execute("UPDATE copy_retrigger_requests SET result_payload = ? WHERE request_id = ?", (json.dumps(result), request_id))
        conn.commit()
        return result
