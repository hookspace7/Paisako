"""Resolve an index level + moneyness preference to a specific option tradingsymbol."""
from __future__ import annotations

import time
from typing import Any, Dict, List, Optional, Tuple, TYPE_CHECKING

from app.services.fno_rules import atm_strike, get_lot_size, get_strike_interval
from app.services.option_chain_service import (
    OPTION_EXCHANGES,
    UNDERLYING_FILTER_ALIASES,
    UNDERLYING_INDEX_MAP,
)

if TYPE_CHECKING:
    from app.broker import BrokerClient

_instruments_cache: Dict[str, Tuple[float, List[Any]]] = {}
_CACHE_TTL = 600  # 10 minutes


def _get_instruments_cached(broker: "BrokerClient", exchange: str) -> List[Any]:
    """Fetch instruments with a 10-minute in-memory cache per exchange."""
    now = time.time()
    cached = _instruments_cache.get(exchange)
    if cached and now - cached[0] < _CACHE_TTL:
        return cached[1]
    rows = broker.instruments(exchange)
    _instruments_cache[exchange] = (now, rows)
    return rows


UNDERLYING_SEGMENT = {
    "NIFTY": "NFO-OPT",
    "BANKNIFTY": "NFO-OPT",
    "FINNIFTY": "NFO-OPT",
    "MIDCPNIFTY": "NFO-OPT",
    "SENSEX": "BFO-OPT",
    "BANKEX": "BFO-OPT",
}

UNDERLYING_EXCHANGE = {
    "NIFTY": "NFO",
    "BANKNIFTY": "NFO",
    "FINNIFTY": "NFO",
    "MIDCPNIFTY": "NFO",
    "SENSEX": "BFO",
    "BANKEX": "BFO",
}


def resolve_option_symbol(
    broker: "BrokerClient",
    underlying: str,
    spot: float,
    moneyness: str = "ATM",
    option_type: str = "CE",
) -> Optional[Dict[str, Any]]:
    """Map an index level + moneyness + CE/PE to a concrete tradingsymbol.

    Args:
        broker: authenticated broker client
        underlying: e.g. "NIFTY", "BANKNIFTY"
        spot: current index level
        moneyness: "ATM" or "ITM"
        option_type: "CE" or "PE"

    Returns:
        dict with tradingsymbol, exchange, strike, expiry, lot_size — or None.
    """
    und = underlying.upper().replace(" ", "")
    segment = UNDERLYING_SEGMENT.get(und, "NFO-OPT")
    target_exchange = UNDERLYING_EXCHANGE.get(und, "NFO")

    interval = get_strike_interval(und, segment) or 50
    atm = atm_strike(spot, und, segment)

    if moneyness.upper() == "ITM":
        if option_type.upper() == "CE":
            target_strike = atm - interval
        else:
            target_strike = atm + interval
    else:
        target_strike = atm

    aliases = UNDERLYING_FILTER_ALIASES.get(und, (und,))

    candidates = []
    for ex in (target_exchange,):
        try:
            rows = _get_instruments_cached(broker, ex)
        except Exception:
            continue
        for inv in rows:
            itype = (inv.get("instrument_type") or "").upper()
            if itype != option_type.upper():
                continue
            name = (inv.get("name") or "").upper()
            if not any(a in name for a in aliases):
                continue
            try:
                strike = float(inv.get("strike", 0))
            except (TypeError, ValueError):
                continue
            if strike != target_strike:
                continue
            expiry_str = str(inv.get("expiry", ""))
            candidates.append({
                "tradingsymbol": inv.get("tradingsymbol"),
                "exchange": inv.get("exchange") or ex,
                "strike": strike,
                "expiry": expiry_str,
                "lot_size": inv.get("lot_size") or get_lot_size(und, segment),
            })

    if not candidates:
        return None

    candidates.sort(key=lambda c: c["expiry"])
    return candidates[0]


def estimate_delta(moneyness: str, option_type: str) -> float:
    """Rough delta estimate for premium P&L approximation."""
    if moneyness.upper() == "ATM":
        return 0.50
    if moneyness.upper() == "ITM":
        return 0.65
    return 0.30
