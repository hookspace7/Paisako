"""
Symbology service — canonical instrument identification, exchange mappings,
and derivative ↔ underlying relationships.

Replaces the flat CSV-based instrument cache with a queryable SQLite store
while keeping backward-compatible helper functions.
"""
from __future__ import annotations

import logging
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.db.database import get_db

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# User-facing symbol aliases (kept for API backward compat)
# ---------------------------------------------------------------------------
SYMBOL_ALIASES: dict[str, str] = {
    "NSE:NIFTY": "NSE:NIFTY 50",
    "NSE:NIFTYBANK": "NSE:NIFTY BANK",
    "NSE:MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
    "NIFTY": "NSE:NIFTY 50",
    "NIFTY50": "NSE:NIFTY 50",
    "BANKNIFTY": "NSE:NIFTY BANK",
    "SENSEX": "BSE:SENSEX",
    "FINNIFTY": "NSE:NIFTY FIN SERVICE",
    "MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
}

DERIVATIVE_UNDERLYING_MAP: dict[str, str] = {
    "NIFTY": "NSE:NIFTY 50",
    "BANKNIFTY": "NSE:NIFTY BANK",
    "FINNIFTY": "NSE:NIFTY FIN SERVICE",
    "MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
    "SENSEX": "BSE:SENSEX",
    "SENSEX50": "BSE:SENSEX",
    "BANKEX": "BSE:BANKEX",
}


def normalize_symbol(symbol: str) -> str:
    """Resolve aliases and ensure exchange:tradingsymbol format."""
    s = symbol.strip().upper()
    if s in SYMBOL_ALIASES:
        return SYMBOL_ALIASES[s]
    if ":" in s:
        return SYMBOL_ALIASES.get(s, s)
    return SYMBOL_ALIASES.get(s, f"NSE:{s}")


def underlying_for_derivative(name: str) -> Optional[str]:
    """Given a derivative's 'name' field (e.g. NIFTY), return spot symbol key."""
    return DERIVATIVE_UNDERLYING_MAP.get(name.upper().strip())


# ---------------------------------------------------------------------------
# Instrument DB operations
# ---------------------------------------------------------------------------

def upsert_instruments(instruments: Sequence[Dict[str, Any]]) -> int:
    """Bulk upsert instruments into the SQLite store. Returns count written."""
    if not instruments:
        return 0

    sql = """
        INSERT OR REPLACE INTO instruments (
            instrument_token, exchange, tradingsymbol, name, isin,
            instrument_type, segment, tick_size, lot_size, strike,
            expiry, underlying, exchange_token, last_refreshed
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    """

    rows = []
    for inv in instruments:
        expiry = inv.get("expiry")
        if expiry and hasattr(expiry, "strftime"):
            expiry = expiry.strftime("%Y-%m-%d")
        elif expiry:
            expiry = str(expiry)

        underlying = _infer_underlying(inv)

        rows.append((
            int(inv.get("instrument_token", 0)),
            inv.get("exchange", ""),
            inv.get("tradingsymbol", ""),
            inv.get("name"),
            inv.get("isin"),
            inv.get("instrument_type"),
            inv.get("segment"),
            inv.get("tick_size"),
            inv.get("lot_size", 1),
            inv.get("strike"),
            expiry,
            underlying,
            inv.get("exchange_token"),
        ))

    with get_db() as conn:
        conn.executemany(sql, rows)
        conn.commit()

    logger.info("Upserted %d instruments", len(rows))
    return len(rows)


def _infer_underlying(inv: Dict[str, Any]) -> Optional[str]:
    """Derive the underlying tradingsymbol for F&O contracts."""
    itype = (inv.get("instrument_type") or "").upper()
    if itype in ("CE", "PE", "FUT"):
        return inv.get("name") or None
    return None


def get_token(exchange: str, tradingsymbol: str) -> Optional[int]:
    with get_db() as conn:
        row = conn.execute(
            "SELECT instrument_token FROM instruments WHERE exchange=? AND tradingsymbol=?",
            (exchange, tradingsymbol),
        ).fetchone()
    return int(row["instrument_token"]) if row else None


def get_instrument(exchange: str, tradingsymbol: str) -> Optional[Dict[str, Any]]:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM instruments WHERE exchange=? AND tradingsymbol=?",
            (exchange, tradingsymbol),
        ).fetchone()
    return dict(row) if row else None


def lookup_by_symbol(symbol: str) -> Optional[Dict[str, Any]]:
    """Lookup by 'exchange:tradingsymbol' key (with alias resolution)."""
    norm = normalize_symbol(symbol)
    if ":" not in norm:
        return None
    exchange, ts = norm.split(":", 1)
    return get_instrument(exchange, ts)


def get_token_for_symbol(symbol: str) -> Optional[int]:
    """Resolve symbol to instrument_token (backward-compat with instrument_service)."""
    norm = normalize_symbol(symbol)
    if ":" not in norm:
        return None
    exchange, ts = norm.split(":", 1)
    return get_token(exchange, ts)


def search_instruments(
    query: str,
    exchange: Optional[str] = None,
    instrument_type: Optional[str] = None,
    limit: int = 20,
) -> List[Dict[str, Any]]:
    """Search instruments by tradingsymbol or name substring."""
    q = f"%{query.upper()}%"
    conditions = ["(UPPER(tradingsymbol) LIKE ? OR UPPER(name) LIKE ?)"]
    params: list[Any] = [q, q]

    if exchange:
        conditions.append("exchange = ?")
        params.append(exchange.upper())
    if instrument_type:
        conditions.append("instrument_type = ?")
        params.append(instrument_type.upper())

    where = " AND ".join(conditions)
    params.append(limit)

    with get_db() as conn:
        rows = conn.execute(
            f"SELECT * FROM instruments WHERE {where} LIMIT ?", params
        ).fetchall()
    return [dict(r) for r in rows]


def get_derivatives_for_underlying(
    underlying_name: str,
    instrument_type: Optional[str] = None,
    expiry: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """List F&O contracts for an underlying (e.g. 'NIFTY')."""
    conditions = ["underlying = ?"]
    params: list[Any] = [underlying_name.upper()]

    if instrument_type:
        conditions.append("instrument_type = ?")
        params.append(instrument_type.upper())
    if expiry:
        conditions.append("expiry = ?")
        params.append(expiry)

    where = " AND ".join(conditions)

    with get_db() as conn:
        rows = conn.execute(
            f"SELECT * FROM instruments WHERE {where} ORDER BY strike, expiry", params
        ).fetchall()
    return [dict(r) for r in rows]


def get_expiry_dates(underlying_name: str, instrument_type: str = "CE") -> List[str]:
    """Distinct expiry dates for an underlying, sorted ascending."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT DISTINCT expiry FROM instruments "
            "WHERE underlying = ? AND instrument_type = ? AND expiry IS NOT NULL "
            "ORDER BY expiry",
            (underlying_name.upper(), instrument_type.upper()),
        ).fetchall()
    return [r["expiry"] for r in rows]


def instrument_count() -> int:
    with get_db() as conn:
        row = conn.execute("SELECT COUNT(*) AS cnt FROM instruments").fetchone()
    return int(row["cnt"]) if row else 0


def last_refresh_time() -> Optional[str]:
    with get_db() as conn:
        row = conn.execute(
            "SELECT MAX(last_refreshed) AS lr FROM instruments"
        ).fetchone()
    return row["lr"] if row else None
