"""Assemble live broker account data without blocking on a single slow call."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any, Callable

from app.broker import BrokerClient
from app.services.user_service import get_user_by_id, load_broker_snapshot, save_broker_snapshot


def _flatten_positions(raw: Any) -> list[dict]:
    if isinstance(raw, list):
        return [item for item in raw if isinstance(item, dict)]
    if isinstance(raw, dict):
        nested = raw.get("net") or raw.get("day") or raw.get("positions") or []
        if isinstance(nested, list):
            return [item for item in nested if isinstance(item, dict)]
    return []


def _strip_secrets(value: Any) -> Any:
    if isinstance(value, dict):
        blocked = {"api_key", "api_secret", "access_token", "signature", "raw"}
        return {k: _strip_secrets(v) for k, v in value.items() if k not in blocked}
    if isinstance(value, list):
        return [_strip_secrets(item) for item in value[:80]]
    return value


def _unique_errors(errors: dict[str, str]) -> dict[str, str]:
    seen: set[str] = set()
    unique: dict[str, str] = {}
    for label, message in errors.items():
        if message in seen:
            continue
        seen.add(message)
        unique[label] = message
    return unique


def _call(label: str, fn: Callable[[], Any]) -> tuple[str, Any, str | None]:
    try:
        return label, fn(), None
    except Exception as exc:
        return label, None, str(exc)[:280]


def build_account_overview(broker: BrokerClient, user_id: str | None = None) -> dict[str, Any]:
    results: dict[str, Any] = {}
    errors: dict[str, str] = {}
    jobs: dict[str, Callable[[], Any]] = {
        "profile": getattr(broker, "profile"),
        "margins": broker.margins,
        "positions": broker.positions,
        "trades": getattr(broker, "trades", lambda: []),
        "orders": getattr(broker, "orders", lambda: []),
    }
    with ThreadPoolExecutor(max_workers=5) as pool:
        futures = {pool.submit(_call, name, fn): name for name, fn in jobs.items()}
        for future in as_completed(futures):
            label, value, error = future.result()
            if error:
                errors[label] = error
            else:
                results[label] = value

    profile = results.get("profile") if isinstance(results.get("profile"), dict) else {}
    if user_id:
        app_user = get_user_by_id(user_id) or {}
        profile["user_name"] = app_user.get("user_name") or profile.get("user_name") or "Delta account"
        profile["email"] = app_user.get("email") or profile.get("email") or ""
        if not profile.get("user_id") or profile.get("user_id") == "delta-account":
            profile["user_id"] = str(app_user.get("user_id") or user_id)
    margins = results.get("margins") if results.get("margins") is not None else {}
    positions_raw = results.get("positions") or {}
    trades = results.get("trades") if isinstance(results.get("trades"), list) else []
    orders = results.get("orders") if isinstance(results.get("orders"), list) else []

    positions = _flatten_positions(positions_raw)
    open_positions = [pos for pos in positions if float(pos.get("quantity") or 0)]
    unrealized = sum(float(pos.get("unrealized_pnl") or 0) for pos in positions)
    realized = sum(float(pos.get("realized_pnl") or 0) for pos in positions)
    if not realized and not unrealized:
        realized = sum(float(pos.get("pnl") or 0) for pos in positions)

    wallets = []
    currency = "USD"
    available = 0.0
    equity = 0.0
    if isinstance(margins, dict):
        delta = margins.get("delta") if isinstance(margins.get("delta"), dict) else None
        source = delta or margins.get("equity") or next((v for v in margins.values() if isinstance(v, dict)), {})
        wallets = source.get("wallets") or []
        currency = source.get("currency") or "USD"
        cash = (source.get("available") or {}).get("cash") if isinstance(source.get("available"), dict) else source.get("available")
        available = float(cash or 0)
        equity = float(source.get("net") or 0)

    overview = {
        "broker": getattr(broker, "broker_name", "delta"),
        "profile": _strip_secrets(profile),
        "balances": {"currency": currency, "available": available, "equity": equity, "wallets": _strip_secrets(wallets)},
        "positions": _strip_secrets(open_positions),
        "trades": _strip_secrets(trades[:50]),
        "orders": _strip_secrets(orders[:50]),
        "pnl": {"unrealized": unrealized, "realized": realized, "total": unrealized + realized},
        "errors": _unique_errors(errors),
        "live": True,
        "last_synced_at": datetime.now(timezone.utc).isoformat(),
        "cached": False,
    }

    if user_id:
        if errors and not (profile or wallets or open_positions or trades):
            cached = load_broker_snapshot(user_id)
            if cached:
                cached["errors"] = {**(cached.get("errors") or {}), **errors, "live": "Live broker fetch failed; showing last successful snapshot."}
                return cached
        from app.services.trade_ledger_service import persist_trade_ledger
        persist_trade_ledger(
            user_id,
            overview["broker"],
            None if "positions" in errors else positions,
            trades,
            orders,
            currency=currency,
        )
        save_broker_snapshot(user_id, {k: v for k, v in overview.items() if k != "errors"}, error="; ".join(f"{k}: {v}" for k, v in errors.items()) or None)
    return overview
