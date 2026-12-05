"""
Async-safe strategy evaluation for WebSocket ticks (throttled, executor offload).
"""
from __future__ import annotations

import asyncio
import hashlib
import time
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, TYPE_CHECKING

from fastapi import WebSocket

from app.services.instrument_service import get_instrument_token
from app.services.risk_engine import get_or_create_state
from app.services.option_chain_service import build_option_chain_summary
from app.services.strategy_engine import run_evaluation, to_ws_payload
from app.services.strategy_execution import maybe_auto_execute

if TYPE_CHECKING:
    from app.broker import BrokerClient

_THROTTLE_SEC = 15.0
_last_eval_mono: Dict[str, float] = {}


def automatic_execution_allowed(websocket: WebSocket, access_token: str) -> bool:
    """Recheck the persisted workspace and broker on an already-open price stream."""
    from starlette.requests import Request
    from app.auth.session import get_session_payload, get_session
    from app.services.user_service import get_user_by_id
    scope = {**websocket.scope, "type": "http"}
    request = Request(scope)
    payload = get_session_payload(request) or {}
    user_id = payload.get("app_user_id")
    user = get_user_by_id(str(user_id)) if user_id else None
    return bool(user and user.get("role") != "host" and user.get("trading_mode") == "AUTOMATED"
                and payload.get("broker") and get_session(request) == access_token)


def _uk(access_token: str) -> str:
    return hashlib.sha256(access_token.encode()).hexdigest()[:16]


def _throttle_key(access_token: str, price_key: str) -> str:
    return f"{_uk(access_token)}:{price_key}"


def _infer_underlying(price_key: str) -> Optional[str]:
    u = price_key.upper().replace(" ", "")
    if ("BANK" in u and "NIFTY" in u) or "NIFTYBANK" in u:
        return "BANKNIFTY"
    if "NIFTY" in u:
        return "NIFTY"
    if "SENSEX" in u:
        return "SENSEX"
    if "FIN" in u and "NIFTY" in u:
        return "FINNIFTY"
    if "MIDCAP" in u or "MIDCP" in u:
        return "MIDCPNIFTY"
    return None


def _sync_evaluate_strategies(
    access_token: str,
    broker: "BrokerClient",
    price_key: str,
    price: float,
) -> List[Dict[str, Any]]:
    token = get_instrument_token(broker, price_key)
    if not token:
        return []
    to_dt = datetime.now()
    from_dt = to_dt - timedelta(days=160)
    try:
        candles = broker.historical_data(token, from_dt, to_dt, "day")
    except Exception:
        return []
    if not candles or len(candles) < 25:
        return []

    opt = None
    und = _infer_underlying(price_key)
    if und:
        try:
            opt = build_option_chain_summary(broker, und, max_strikes=12)
        except Exception:
            opt = None

    sym_label = price_key.split(":")[-1] if ":" in price_key else price_key
    profile = get_or_create_state(access_token).profile
    return run_evaluation(
        access_token,
        sym_label,
        float(price),
        candles,
        opt,
        risk_profile_for_levels=profile,
    )


async def schedule_strategy_evaluation(
    websocket: WebSocket,
    access_token: str,
    broker: "BrokerClient",
    price_key: str,
    price: float,
) -> None:
    """Fire-and-forget from price loop; throttled; CPU/IO work in default executor."""
    tk = _throttle_key(access_token, price_key)
    now = time.monotonic()
    if now - _last_eval_mono.get(tk, 0) < _THROTTLE_SEC:
        return
    _last_eval_mono[tk] = now

    loop = asyncio.get_event_loop()

    def job():
        return _sync_evaluate_strategies(access_token, broker, price_key, price)

    try:
        signals = await loop.run_in_executor(None, job)
    except Exception:
        return

    for sig in signals or []:
        try:
            await websocket.send_json(to_ws_payload(sig))
        except Exception:
            break

    def auto_job():
        if not automatic_execution_allowed(websocket, access_token):
            return []
        results = []
        for sig in signals or []:
            r = maybe_auto_execute(access_token, broker, sig, trade_symbol=price_key.replace(" ", ""))
            if r:
                results.append(r)
        return results

    try:
        auto_results = await loop.run_in_executor(None, auto_job)
        for ar in auto_results or []:
            if ar.get("executed"):
                try:
                    await websocket.send_json({"type": "strategy_auto_executed", "data": ar})
                except Exception:
                    break
    except Exception:
        pass
