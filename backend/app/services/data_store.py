"""
Historical data store — local OHLCV cache backed by SQLite.

Fetches from broker on miss, stores locally, and serves backtests without
repeated API calls. Supports gap detection and incremental fill.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple, TYPE_CHECKING

if TYPE_CHECKING:
    from app.broker import BrokerClient

from app.db.database import get_db
from app.services.symbology import get_token_for_symbol, normalize_symbol

logger = logging.getLogger(__name__)

VALID_INTERVALS = (
    "minute", "3minute", "5minute", "10minute",
    "15minute", "30minute", "60minute", "day",
)

_BROKER_MAX_DAYS: dict[str, int] = {
    "minute": 30,
    "3minute": 90,
    "5minute": 90,
    "10minute": 90,
    "15minute": 180,
    "30minute": 365,
    "60minute": 365,
    "day": 2000,
}


# ---------------------------------------------------------------------------
# Core read/write
# ---------------------------------------------------------------------------

def store_candles(
    instrument_token: int,
    interval: str,
    candles: List[Dict[str, Any]],
) -> int:
    """Upsert OHLCV candles into local store. Returns count written."""
    if not candles:
        return 0

    sql = """
        INSERT OR REPLACE INTO candles
            (instrument_token, interval, ts, open, high, low, close, volume, oi)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """
    rows = []
    for c in candles:
        ts = c.get("date")
        if ts is None:
            continue
        if hasattr(ts, "strftime"):
            ts_str = ts.strftime("%Y-%m-%d %H:%M:%S")
        else:
            ts_str = str(ts)[:19]

        rows.append((
            instrument_token,
            interval,
            ts_str,
            float(c["open"]),
            float(c["high"]),
            float(c["low"]),
            float(c["close"]),
            int(c.get("volume", 0)),
            c.get("oi"),
        ))

    with get_db() as conn:
        conn.executemany(sql, rows)
        conn.commit()

    return len(rows)


def query_candles(
    instrument_token: int,
    interval: str,
    from_ts: str,
    to_ts: str,
) -> List[Dict[str, Any]]:
    """Read stored candles for a token/interval/date range."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT ts, open, high, low, close, volume, oi FROM candles "
            "WHERE instrument_token = ? AND interval = ? AND ts >= ? AND ts <= ? "
            "ORDER BY ts",
            (instrument_token, interval, from_ts, to_ts),
        ).fetchall()

    return [
        {
            "date": r["ts"],
            "open": r["open"],
            "high": r["high"],
            "low": r["low"],
            "close": r["close"],
            "volume": r["volume"],
            "oi": r["oi"],
        }
        for r in rows
    ]


def candle_count(instrument_token: int, interval: str) -> int:
    with get_db() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM candles WHERE instrument_token = ? AND interval = ?",
            (instrument_token, interval),
        ).fetchone()
    return int(row["cnt"]) if row else 0


def stored_range(
    instrument_token: int, interval: str
) -> Optional[Tuple[str, str]]:
    """Return (earliest_ts, latest_ts) stored, or None if empty."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT MIN(ts) AS mn, MAX(ts) AS mx FROM candles "
            "WHERE instrument_token = ? AND interval = ?",
            (instrument_token, interval),
        ).fetchone()
    if row and row["mn"]:
        return (row["mn"], row["mx"])
    return None


# ---------------------------------------------------------------------------
# Gap detection
# ---------------------------------------------------------------------------

def detect_gaps(
    instrument_token: int,
    interval: str,
    from_ts: str,
    to_ts: str,
) -> List[Tuple[str, str]]:
    """
    Identify date ranges within [from_ts, to_ts] that have no stored candles.
    Returns list of (gap_start, gap_end) ISO strings.
    """
    with get_db() as conn:
        fetches = conn.execute(
            "SELECT from_ts, to_ts FROM data_fetch_log "
            "WHERE instrument_token = ? AND interval = ? "
            "  AND to_ts >= ? AND from_ts <= ? "
            "ORDER BY from_ts",
            (instrument_token, interval, from_ts, to_ts),
        ).fetchall()

    if not fetches:
        return [(from_ts, to_ts)]

    gaps: list[Tuple[str, str]] = []
    cursor = from_ts
    for f in fetches:
        if f["from_ts"] > cursor:
            gaps.append((cursor, f["from_ts"]))
        cursor = max(cursor, f["to_ts"])
    if cursor < to_ts:
        gaps.append((cursor, to_ts))

    return gaps


def _log_fetch(
    instrument_token: int,
    interval: str,
    from_ts: str,
    to_ts: str,
    row_count: int,
) -> None:
    with get_db() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO data_fetch_log "
            "(instrument_token, interval, from_ts, to_ts, row_count) "
            "VALUES (?, ?, ?, ?, ?)",
            (instrument_token, interval, from_ts, to_ts, row_count),
        )
        conn.commit()


# ---------------------------------------------------------------------------
# Fetch-and-store from broker (with chunking for API limits)
# ---------------------------------------------------------------------------

def _parse_dt(s: str) -> datetime:
    """Parse ISO date or datetime string."""
    s = s.strip()[:19]
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            continue
    raise ValueError(f"Cannot parse datetime: {s}")


def fetch_and_store(
    broker: "BrokerClient",
    symbol: str,
    interval: str,
    from_date: str,
    to_date: str,
) -> Dict[str, Any]:
    """
    Fetch historical data from broker, store locally, and return summary.
    Automatically chunks requests to stay within API limits.
    Only fetches gaps — already-stored ranges are skipped.
    """
    if interval not in VALID_INTERVALS:
        raise ValueError(f"Invalid interval: {interval}")

    norm = normalize_symbol(symbol)
    token = get_token_for_symbol(norm)
    if token is None:
        raise ValueError(f"Unknown symbol: {symbol}")

    from_dt = _parse_dt(from_date)
    to_dt = _parse_dt(to_date)

    gaps = detect_gaps(
        token, interval,
        from_dt.strftime("%Y-%m-%d %H:%M:%S"),
        to_dt.strftime("%Y-%m-%d %H:%M:%S"),
    )

    if not gaps:
        existing = candle_count(token, interval)
        return {
            "symbol": norm,
            "interval": interval,
            "fetched": 0,
            "already_stored": existing,
            "gaps_filled": 0,
        }

    max_days = _BROKER_MAX_DAYS.get(interval, 365)
    total_fetched = 0
    gaps_filled = 0

    for gap_start_s, gap_end_s in gaps:
        g_start = _parse_dt(gap_start_s)
        g_end = _parse_dt(gap_end_s)

        chunk_start = g_start
        while chunk_start < g_end:
            chunk_end = min(chunk_start + timedelta(days=max_days), g_end)

            if interval == "day":
                cs = chunk_start.replace(hour=0, minute=0, second=0)
                ce = chunk_end.replace(hour=23, minute=59, second=59)
            else:
                cs = chunk_start.replace(hour=9, minute=15, second=0)
                ce = chunk_end.replace(hour=15, minute=30, second=0)

            try:
                candles = broker.historical_data(token, cs, ce, interval)
                if candles:
                    n = store_candles(token, interval, candles)
                    total_fetched += n
                    _log_fetch(
                        token, interval,
                        cs.strftime("%Y-%m-%d %H:%M:%S"),
                        ce.strftime("%Y-%m-%d %H:%M:%S"),
                        n,
                    )
            except Exception as e:
                logger.warning(
                    "Broker fetch failed for %s [%s] %s→%s: %s",
                    norm, interval, cs, ce, e,
                )

            chunk_start = chunk_end + timedelta(seconds=1)
            gaps_filled += 1

    return {
        "symbol": norm,
        "interval": interval,
        "fetched": total_fetched,
        "already_stored": candle_count(token, interval),
        "gaps_filled": gaps_filled,
    }


def get_candles_for_backtest(
    broker: "BrokerClient",
    symbol: str,
    interval: str,
    from_date: str,
    to_date: str,
    *,
    auto_fetch: bool = True,
) -> List[Dict[str, Any]]:
    """
    Primary interface for the backtest engine: returns candles from local store,
    optionally fetching missing data from broker first.
    """
    norm = normalize_symbol(symbol)
    token = get_token_for_symbol(norm)
    if token is None:
        raise ValueError(f"Unknown symbol: {symbol}")

    from_ts = _parse_dt(from_date).strftime("%Y-%m-%d %H:%M:%S")
    to_ts = _parse_dt(to_date).strftime("%Y-%m-%d %H:%M:%S")

    if auto_fetch:
        gaps = detect_gaps(token, interval, from_ts, to_ts)
        if gaps:
            fetch_and_store(broker, symbol, interval, from_date, to_date)

    return query_candles(token, interval, from_ts, to_ts)


# ---------------------------------------------------------------------------
# Maintenance
# ---------------------------------------------------------------------------

def purge_old_candles(
    interval: str,
    older_than_days: int = 365,
) -> int:
    """Delete candles older than a threshold to manage DB size."""
    cutoff = (datetime.now() - timedelta(days=older_than_days)).strftime("%Y-%m-%d")
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM candles WHERE interval = ? AND ts < ?",
            (interval, cutoff),
        )
        conn.commit()
        return cur.rowcount


def storage_stats() -> Dict[str, Any]:
    """Summary of what's stored."""
    with get_db() as conn:
        total = conn.execute("SELECT COUNT(*) AS c FROM candles").fetchone()["c"]
        by_interval = conn.execute(
            "SELECT interval, COUNT(*) AS cnt, MIN(ts) AS earliest, MAX(ts) AS latest "
            "FROM candles GROUP BY interval ORDER BY interval"
        ).fetchall()
        instruments_with_data = conn.execute(
            "SELECT COUNT(DISTINCT instrument_token) AS c FROM candles"
        ).fetchone()["c"]

    return {
        "total_candles": total,
        "instruments_with_data": instruments_with_data,
        "by_interval": [dict(r) for r in by_interval],
    }
