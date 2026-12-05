"""Live SMC alerts when a new FVG or BOS forms on the latest bars."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, TYPE_CHECKING

from app.services.instrument_service import get_instrument_token, normalize_symbol_for_broker
from app.services.smc_service import recent_structure_events
from app.services.trade_validation import build_analysis_snapshot

if TYPE_CHECKING:
    from app.broker import BrokerClient

_state: Dict[str, str] = {}


def _key(access_token: str, symbol: str, interval: str) -> str:
    digest = hashlib.sha256(access_token.encode()).hexdigest()[:16]
    return f"{digest}:{symbol.upper()}:{interval}"


def _fetch_intraday_candles(broker: "BrokerClient", symbol: str, interval: str, days: int = 5) -> List[dict]:
    normalized = normalize_symbol_for_broker(broker, symbol)
    token = get_instrument_token(broker, normalized)
    if not token and broker.broker_name == "delta" and hasattr(broker, "_product_id"):
        try:
            token = broker._product_id(normalized)
        except Exception:
            token = None
    if not token:
        if broker.broker_name == "delta" or symbol.upper().startswith("DELTA:"):
            from app.services.delta_market import candles as delta_candles
            return delta_candles(symbol, interval=interval, days=days)
        return []
    now = datetime.now()
    from_dt = now - timedelta(days=days)
    if broker.broker_name != "delta":
        from_dt = from_dt.replace(hour=9, minute=15, second=0, microsecond=0)
        now = now.replace(hour=15, minute=30, second=0, microsecond=0)
    try:
        return broker.historical_data(token, from_dt, now, interval)
    except Exception:
        return []


def scan_smc_alerts(
    access_token: str,
    broker: "BrokerClient",
    symbol: str,
    *,
    interval: str = "5minute",
    bars_back: int = 2,
) -> List[Dict[str, Any]]:
    """
    Return WebSocket payloads when a fresh FVG or BOS/CHoCH appears on recent bars.
    Deduped per user/symbol/interval until the event fingerprint changes.
    """
    candles = _fetch_intraday_candles(broker, symbol, interval)
    if len(candles) < 10:
        return []
    analysis = build_analysis_snapshot(candles, interval, continuous=broker.broker_name == "delta" or symbol.upper().startswith("DELTA:"))
    recent = recent_structure_events(analysis, bars_back=bars_back)
    if not recent:
        return []
    state_key = _key(access_token, symbol, interval)
    previous = set(json.loads(_state.get(state_key, "[]")))
    identities = {json.dumps({k: e.get(k) for k in ("kind", "direction", "time", "level", "top", "bottom")}, sort_keys=True): e for e in recent}
    _state[state_key] = json.dumps(list(identities))
    recent = [e for key, e in identities.items() if key not in previous]

    normalized = normalize_symbol_for_broker(broker, symbol)
    payloads: List[Dict[str, Any]] = []
    for event in recent:
        direction = event.get("direction", "neutral")
        trade_hint = "BUY" if direction == "bullish" else "SELL" if direction == "bearish" else "WAIT"
        kind = event.get("kind", "SMC")
        if kind == "FVG":
            message = f"New {direction} fair value gap on {normalized}"
        else:
            message = f"{kind} {direction} on {normalized} at {event.get('level')}"
        payloads.append({
            "type": "smc_alert",
            "symbol": normalized,
            "interval": interval,
            "event": event,
            "signal": analysis.get("signal", trade_hint),
            "bias": analysis.get("bias"),
            "confidence": analysis.get("confidence"),
            "message": message,
            "time": datetime.utcnow().isoformat() + "Z",
            "analysis": {
                "last_price": analysis.get("last_price"),
                "confluence": analysis.get("confluence"),
            },
        })
    return payloads
