"""PostgreSQL connection management and lifecycle."""
from __future__ import annotations

import re
import threading
from contextlib import contextmanager
from typing import Any, Generator, Iterable, Sequence
from urllib.parse import urlparse

import psycopg2
from psycopg2.extras import RealDictCursor

from app.config import settings
from app.db.schema import MIGRATIONS

_local = threading.local()


def _adapt_sql(sql: str) -> str:
    sql = sql.replace("datetime('now')", "CURRENT_TIMESTAMP")
    sql = sql.replace("date('now')", "CURRENT_DATE")
    sql = re.sub(r"ON CONFLICT\s*\(", "ON CONFLICT (", sql)
    sql = sql.replace("INSERT OR IGNORE INTO", "INSERT INTO")
    sql = sql.replace("INSERT OR REPLACE INTO", "INSERT INTO")
    sql = sql.replace("?", "%s")
    return sql


def _split_statements(sql: str) -> list[str]:
    statements: list[str] = []
    buf: list[str] = []
    for line in sql.splitlines():
        stripped = line.strip()
        if stripped.startswith("--"):
            continue
        buf.append(line)
        if stripped.endswith(";"):
            stmt = "\n".join(buf).strip().rstrip(";")
            if stmt:
                statements.append(stmt)
            buf = []
    rest = "\n".join(buf).strip().rstrip(";")
    if rest:
        statements.append(rest)
    return statements


class PgCursor:
    def __init__(self, cursor: Any):
        self._cursor = cursor

    @property
    def rowcount(self) -> int:
        return self._cursor.rowcount

    def fetchone(self):
        return self._cursor.fetchone()

    def fetchall(self):
        return self._cursor.fetchall()


class PgConnection:
    def __init__(self, raw: Any):
        self.raw = raw

    def execute(self, sql: str, params: Sequence[Any] | None = None) -> PgCursor:
        ignore = "OR IGNORE" in sql.upper()
        adapted = _adapt_sql(sql)
        if ignore and "ON CONFLICT" not in adapted.upper():
            adapted = adapted.rstrip() + " ON CONFLICT DO NOTHING"
        cur = self.raw.cursor(cursor_factory=RealDictCursor)
        if params is None:
            cur.execute(adapted)
        else:
            cur.execute(adapted, tuple(params))
        return PgCursor(cur)

    def executemany(self, sql: str, seq: Iterable[Sequence[Any]]) -> PgCursor:
        adapted = _adapt_sql(sql)
        upper = adapted.strip().upper()
        if upper.startswith("INSERT INTO CANDLES"):
            adapted = adapted.rstrip() + (
                " ON CONFLICT (instrument_token, interval, ts) DO UPDATE SET "
                "open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low, "
                "close = EXCLUDED.close, volume = EXCLUDED.volume, oi = EXCLUDED.oi"
            )
        elif upper.startswith("INSERT INTO INSTRUMENTS"):
            adapted = adapted.rstrip() + (
                " ON CONFLICT (exchange, tradingsymbol) DO UPDATE SET "
                "instrument_token = EXCLUDED.instrument_token, name = EXCLUDED.name, "
                "isin = EXCLUDED.isin, instrument_type = EXCLUDED.instrument_type, "
                "segment = EXCLUDED.segment, tick_size = EXCLUDED.tick_size, "
                "lot_size = EXCLUDED.lot_size, strike = EXCLUDED.strike, expiry = EXCLUDED.expiry, "
                "underlying = EXCLUDED.underlying, exchange_token = EXCLUDED.exchange_token, "
                "last_refreshed = EXCLUDED.last_refreshed"
            )
        elif upper.startswith("INSERT INTO FNO_CONTRACT_SPECS"):
            adapted = adapted.rstrip() + " ON CONFLICT (underlying, segment, effective_from) DO NOTHING"
        cur = self.raw.cursor(cursor_factory=RealDictCursor)
        cur.executemany(adapted, list(seq))
        return PgCursor(cur)

    def executescript(self, sql: str) -> None:
        ddl = sql.replace("datetime('now')", "CURRENT_TIMESTAMP")
        ddl = ddl.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY")
        ddl = ddl.replace(") WITHOUT ROWID", ")")
        cur = self.raw.cursor()
        for stmt in _split_statements(ddl):
            cur.execute(stmt)

    def commit(self) -> None:
        self.raw.commit()

    def rollback(self) -> None:
        self.raw.rollback()

    def close(self) -> None:
        self.raw.close()


def _connect():
    parsed = urlparse(settings.DATABASE_URL)
    return psycopg2.connect(
        dbname=(parsed.path or "/tradehook").lstrip("/") or "tradehook",
        user=parsed.username or "tradehook",
        password=parsed.password or "tradehook",
        host=parsed.hostname or "127.0.0.1",
        port=parsed.port or 5432,
        connect_timeout=3,
    )


def _get_connection() -> PgConnection:
    conn: PgConnection | None = getattr(_local, "conn", None)
    if conn is None or getattr(conn.raw, "closed", 1):
        conn = PgConnection(_connect())
        _local.conn = conn
    return conn


@contextmanager
def get_db() -> Generator[PgConnection, None, None]:
    conn = _get_connection()
    try:
        yield conn
    except Exception:
        conn.rollback()
        raise


def init_db() -> None:
    with get_db() as conn:
        cur = conn.raw.cursor()
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS _migrations (
              version INTEGER PRIMARY KEY,
              applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        cur.execute("SELECT version FROM _migrations")
        applied = {row[0] for row in cur.fetchall()}
        for version, sql in sorted(MIGRATIONS.items()):
            if version not in applied:
                conn.executescript(sql)
                cur.execute("INSERT INTO _migrations (version) VALUES (%s)", (version,))
        conn.commit()


def close_db() -> None:
    conn: PgConnection | None = getattr(_local, "conn", None)
    if conn is not None:
        conn.close()
        _local.conn = None
