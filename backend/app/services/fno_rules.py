"""
F&O rules engine — expiry computation, lot sizes, strike intervals, and roll logic.

Covers NSE (NFO) and BSE (BFO) index/stock derivatives with SEBI-standard
weekly and monthly expiry rules for the Indian market.
"""
from __future__ import annotations

import logging
import math
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Sequence

from app.db.database import get_db

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Default contract specifications (seeded on first run)
# ---------------------------------------------------------------------------
# These match SEBI/exchange published specs as of 2024-25.
# Rows with effective_to = NULL are "current"; historical lot changes
# can be added with bounded date ranges.

_DEFAULT_SPECS: list[dict[str, Any]] = [
    # NIFTY
    {"underlying": "NIFTY", "segment": "NFO-OPT", "lot_size": 25, "tick_size": 0.05,
     "strike_interval": 50, "expiry_type": "weekly", "expiry_weekday": 3,
     "effective_from": "2024-01-01", "margin_pct": 12.0, "freeze_qty": 1800},
    {"underlying": "NIFTY", "segment": "NFO-FUT", "lot_size": 25, "tick_size": 0.05,
     "strike_interval": None, "expiry_type": "monthly", "expiry_weekday": 3,
     "effective_from": "2024-01-01", "margin_pct": 12.0, "freeze_qty": 1800},

    # BANKNIFTY
    {"underlying": "BANKNIFTY", "segment": "NFO-OPT", "lot_size": 15, "tick_size": 0.05,
     "strike_interval": 100, "expiry_type": "weekly", "expiry_weekday": 2,
     "effective_from": "2024-01-01", "margin_pct": 14.0, "freeze_qty": 900},
    {"underlying": "BANKNIFTY", "segment": "NFO-FUT", "lot_size": 15, "tick_size": 0.05,
     "strike_interval": None, "expiry_type": "monthly", "expiry_weekday": 3,
     "effective_from": "2024-01-01", "margin_pct": 14.0, "freeze_qty": 900},

    # FINNIFTY
    {"underlying": "FINNIFTY", "segment": "NFO-OPT", "lot_size": 25, "tick_size": 0.05,
     "strike_interval": 50, "expiry_type": "weekly", "expiry_weekday": 1,
     "effective_from": "2024-01-01", "margin_pct": 12.0, "freeze_qty": 1800},
    {"underlying": "FINNIFTY", "segment": "NFO-FUT", "lot_size": 25, "tick_size": 0.05,
     "strike_interval": None, "expiry_type": "monthly", "expiry_weekday": 3,
     "effective_from": "2024-01-01", "margin_pct": 12.0, "freeze_qty": 1800},

    # MIDCPNIFTY
    {"underlying": "MIDCPNIFTY", "segment": "NFO-OPT", "lot_size": 50, "tick_size": 0.05,
     "strike_interval": 25, "expiry_type": "weekly", "expiry_weekday": 0,
     "effective_from": "2024-01-01", "margin_pct": 14.0, "freeze_qty": 2800},
    {"underlying": "MIDCPNIFTY", "segment": "NFO-FUT", "lot_size": 50, "tick_size": 0.05,
     "strike_interval": None, "expiry_type": "monthly", "expiry_weekday": 3,
     "effective_from": "2024-01-01", "margin_pct": 14.0, "freeze_qty": 2800},

    # SENSEX (BFO)
    {"underlying": "SENSEX", "segment": "BFO-OPT", "lot_size": 10, "tick_size": 0.05,
     "strike_interval": 100, "expiry_type": "weekly", "expiry_weekday": 4,
     "effective_from": "2024-01-01", "margin_pct": 15.0, "freeze_qty": 500},
    {"underlying": "SENSEX", "segment": "BFO-FUT", "lot_size": 10, "tick_size": 0.05,
     "strike_interval": None, "expiry_type": "monthly", "expiry_weekday": 4,
     "effective_from": "2024-01-01", "margin_pct": 15.0, "freeze_qty": 500},

    # BANKEX (BFO)
    {"underlying": "BANKEX", "segment": "BFO-OPT", "lot_size": 15, "tick_size": 0.05,
     "strike_interval": 100, "expiry_type": "weekly", "expiry_weekday": 0,
     "effective_from": "2024-01-01", "margin_pct": 14.0, "freeze_qty": 900},
]

# NSE trading holidays (partial list — in production, fetch from exchange)
_KNOWN_HOLIDAYS: set[date] = set()


def seed_default_specs() -> int:
    """Insert default contract specs if table is empty. Returns rows inserted."""
    with get_db() as conn:
        count = conn.execute("SELECT COUNT(*) AS c FROM fno_contract_specs").fetchone()["c"]
        if count > 0:
            return 0

        sql = """
            INSERT OR IGNORE INTO fno_contract_specs
                (underlying, segment, lot_size, tick_size, strike_interval,
                 expiry_type, expiry_weekday, effective_from, margin_pct, freeze_qty)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """
        rows = [
            (s["underlying"], s["segment"], s["lot_size"], s["tick_size"],
             s.get("strike_interval"), s["expiry_type"], s.get("expiry_weekday", 3),
             s["effective_from"], s.get("margin_pct"), s.get("freeze_qty"))
            for s in _DEFAULT_SPECS
        ]
        conn.executemany(sql, rows)
        conn.commit()
        logger.info("Seeded %d default F&O contract specs", len(rows))
        return len(rows)


# ---------------------------------------------------------------------------
# Contract spec queries
# ---------------------------------------------------------------------------

def get_contract_spec(
    underlying: str,
    segment: str,
    as_of: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """
    Get the active contract spec for an underlying + segment.
    as_of: ISO date string — defaults to today.
    """
    ref = as_of or date.today().isoformat()
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM fno_contract_specs "
            "WHERE underlying = ? AND segment = ? "
            "  AND effective_from <= ? "
            "  AND (effective_to IS NULL OR effective_to >= ?) "
            "ORDER BY effective_from DESC LIMIT 1",
            (underlying.upper(), segment.upper(), ref, ref),
        ).fetchone()
    return dict(row) if row else None


def get_lot_size(underlying: str, segment: str = "NFO-OPT") -> int:
    spec = get_contract_spec(underlying, segment)
    return spec["lot_size"] if spec else 1


def get_strike_interval(underlying: str, segment: str = "NFO-OPT") -> Optional[float]:
    spec = get_contract_spec(underlying, segment)
    return spec["strike_interval"] if spec else None


def list_specs(underlying: Optional[str] = None) -> List[Dict[str, Any]]:
    with get_db() as conn:
        if underlying:
            rows = conn.execute(
                "SELECT * FROM fno_contract_specs WHERE underlying = ? ORDER BY effective_from",
                (underlying.upper(),),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM fno_contract_specs ORDER BY underlying, segment, effective_from"
            ).fetchall()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# Expiry computation
# ---------------------------------------------------------------------------

def _is_trading_day(d: date) -> bool:
    """Saturday, Sunday, or known holiday → not a trading day."""
    if d.weekday() >= 5:
        return False
    return d not in _KNOWN_HOLIDAYS


def _last_weekday_of_month(year: int, month: int, weekday: int) -> date:
    """Last occurrence of weekday (0=Mon..6=Sun) in the given month."""
    if month == 12:
        next_month = date(year + 1, 1, 1)
    else:
        next_month = date(year, month + 1, 1)
    last_day = next_month - timedelta(days=1)

    offset = (last_day.weekday() - weekday) % 7
    candidate = last_day - timedelta(days=offset)
    # If that day is a holiday, roll backward to previous trading day
    while not _is_trading_day(candidate):
        candidate -= timedelta(days=1)
    return candidate


def compute_monthly_expiry(year: int, month: int, weekday: int = 3) -> date:
    """Monthly expiry = last <weekday> of the month, adjusted for holidays."""
    return _last_weekday_of_month(year, month, weekday)


def compute_weekly_expiries(
    year: int,
    month: int,
    weekday: int = 3,
) -> List[date]:
    """All weekly expiry dates (given weekday) in a month, adjusted for holidays."""
    if month == 12:
        next_month = date(year + 1, 1, 1)
    else:
        next_month = date(year, month + 1, 1)
    first = date(year, month, 1)

    expiries: list[date] = []
    d = first + timedelta(days=(weekday - first.weekday()) % 7)
    while d < next_month:
        candidate = d
        while not _is_trading_day(candidate):
            candidate -= timedelta(days=1)
        expiries.append(candidate)
        d += timedelta(days=7)

    return expiries


def nearest_expiry(
    underlying: str,
    segment: str = "NFO-OPT",
    ref_date: Optional[date] = None,
) -> Optional[date]:
    """Next expiry on or after ref_date for the underlying."""
    ref = ref_date or date.today()

    # Try from expiry_calendar table first
    with get_db() as conn:
        row = conn.execute(
            "SELECT expiry_date FROM expiry_calendar "
            "WHERE underlying = ? AND expiry_date >= ? "
            "ORDER BY expiry_date LIMIT 1",
            (underlying.upper(), ref.isoformat()),
        ).fetchone()
        if row:
            return date.fromisoformat(row["expiry_date"])

    # Fall back to live instruments table
    with get_db() as conn:
        row = conn.execute(
            "SELECT MIN(expiry) AS exp FROM instruments "
            "WHERE underlying = ? AND expiry >= ? "
            "  AND instrument_type IN ('CE', 'PE', 'FUT')",
            (underlying.upper(), ref.isoformat()),
        ).fetchone()
        if row and row["exp"]:
            return date.fromisoformat(row["exp"])

    return None


def build_expiry_calendar(
    underlying: str,
    segment: str = "NFO-OPT",
    year: Optional[int] = None,
    months: int = 3,
) -> List[Dict[str, Any]]:
    """
    Compute and store expiry dates for the next N months.
    Uses the contract spec's expiry_type and weekday.
    """
    spec = get_contract_spec(underlying, segment)
    if not spec:
        return []

    today = date.today()
    start_year = year or today.year
    start_month = today.month

    weekday = spec.get("expiry_weekday", 3)
    is_weekly = spec.get("expiry_type") == "weekly"

    entries: list[dict[str, Any]] = []
    for offset in range(months):
        m = ((start_month - 1 + offset) % 12) + 1
        y = start_year + ((start_month - 1 + offset) // 12)

        if is_weekly:
            for exp in compute_weekly_expiries(y, m, weekday):
                entries.append({
                    "underlying": underlying.upper(),
                    "expiry_date": exp.isoformat(),
                    "expiry_type": "weekly",
                })
        monthly = compute_monthly_expiry(y, m, weekday)
        entries.append({
            "underlying": underlying.upper(),
            "expiry_date": monthly.isoformat(),
            "expiry_type": "monthly",
        })

    # Mark the nearest future one as current
    for e in entries:
        exp_d = date.fromisoformat(e["expiry_date"])
        e["is_current"] = 1 if exp_d >= today else 0

    # Persist
    with get_db() as conn:
        conn.executemany(
            "INSERT OR REPLACE INTO expiry_calendar "
            "(underlying, expiry_date, expiry_type, is_current) "
            "VALUES (?, ?, ?, ?)",
            [(e["underlying"], e["expiry_date"], e["expiry_type"], e["is_current"])
             for e in entries],
        )
        conn.commit()

    return entries


# ---------------------------------------------------------------------------
# Roll logic
# ---------------------------------------------------------------------------

def should_roll(
    underlying: str,
    current_expiry: str,
    segment: str = "NFO-FUT",
    days_before: int = 2,
) -> bool:
    """
    Returns True if we are within `days_before` trading days of the
    current_expiry, suggesting the position should roll to the next month.
    """
    exp = date.fromisoformat(current_expiry)
    today = date.today()
    if today >= exp:
        return True

    trading_days_left = 0
    d = today
    while d < exp:
        d += timedelta(days=1)
        if _is_trading_day(d):
            trading_days_left += 1
    return trading_days_left <= days_before


def next_month_expiry(
    underlying: str,
    current_expiry: str,
    segment: str = "NFO-FUT",
) -> Optional[date]:
    """Find the next monthly expiry after the current one."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT expiry_date FROM expiry_calendar "
            "WHERE underlying = ? AND expiry_type = 'monthly' AND expiry_date > ? "
            "ORDER BY expiry_date LIMIT 1",
            (underlying.upper(), current_expiry),
        ).fetchone()
        if row:
            return date.fromisoformat(row["expiry_date"])

    # Compute from spec
    exp = date.fromisoformat(current_expiry)
    spec = get_contract_spec(underlying, segment)
    weekday = spec.get("expiry_weekday", 3) if spec else 3
    next_m = exp.month % 12 + 1
    next_y = exp.year + (1 if next_m == 1 else 0)
    return compute_monthly_expiry(next_y, next_m, weekday)


# ---------------------------------------------------------------------------
# Strike helpers
# ---------------------------------------------------------------------------

def round_to_strike(price: float, interval: float) -> float:
    """Round a price to the nearest valid strike."""
    if interval <= 0:
        return price
    return round(price / interval) * interval


def atm_strike(spot: float, underlying: str, segment: str = "NFO-OPT") -> float:
    """ATM strike nearest to spot for the underlying."""
    interval = get_strike_interval(underlying, segment)
    if not interval:
        return round(spot)
    return round_to_strike(spot, interval)


def strike_range(
    spot: float,
    underlying: str,
    n_each_side: int = 10,
    segment: str = "NFO-OPT",
) -> List[float]:
    """Generate a symmetric range of strikes around spot."""
    interval = get_strike_interval(underlying, segment)
    if not interval:
        return [round(spot)]
    atm = round_to_strike(spot, interval)
    return [atm + i * interval for i in range(-n_each_side, n_each_side + 1)]


def set_holidays(holidays: Sequence[date]) -> None:
    """Update the in-memory holiday set (call on startup or from admin)."""
    _KNOWN_HOLIDAYS.clear()
    _KNOWN_HOLIDAYS.update(holidays)


# ---------------------------------------------------------------------------
# Psychological Level Helpers
# ---------------------------------------------------------------------------

def _psych_levels_raw(spot: float, interval: float) -> Dict[str, Any]:
    """Pure math: compute round-number S/R levels from spot price and strike interval."""
    minor_step = interval * 2       # 100 for Nifty (interval=50), 200 for BankNifty
    major_step = interval * 10      # 500 for Nifty, 1000 for BankNifty

    minor_above = math.ceil(spot / minor_step) * minor_step
    minor_below = math.floor(spot / minor_step) * minor_step
    if minor_above == minor_below:
        minor_above += minor_step

    major_above = math.ceil(spot / major_step) * major_step
    major_below = math.floor(spot / major_step) * major_step
    if major_above == major_below:
        major_above += major_step

    atm = round(spot / interval) * interval

    return {
        "atm": atm,
        "minor_above": minor_above,   # nearest round level above (e.g. 24100 when spot=24073)
        "minor_below": minor_below,   # nearest round level below (e.g. 24000 when spot=24073)
        "major_above": major_above,   # next big level above (e.g. 24500 for Nifty)
        "major_below": major_below,   # next big level below (e.g. 24000 for Nifty)
        "minor_step": minor_step,
        "major_step": major_step,
    }


def compute_psychological_levels(spot: float, underlying: str) -> Dict[str, Any]:
    """Compute nearby psychological (round-number) support/resistance levels for an index."""
    interval = float(get_strike_interval(underlying.upper(), "NFO-OPT") or 50)
    return _psych_levels_raw(spot, interval)


def suggest_option_strike(
    spot: float,
    underlying: str,
    direction: str,
    confidence: str = "MEDIUM",
) -> Dict[str, Any]:
    """
    Suggest the optimal option strike for a directional index signal.

    Logic:
    - HIGH confidence → ATM (max delta, captures full move)
    - MEDIUM/LOW bullish → OTM CE at nearest resistance (psychological level above)
    - MEDIUM/LOW bearish → OTM PE at nearest support (psychological level below)

    Returns: option_type, strike, moneyness, reasoning, atm
    """
    interval = float(get_strike_interval(underlying.upper(), "NFO-OPT") or 50)
    psych = _psych_levels_raw(spot, interval)
    atm = psych["atm"]

    is_bullish = direction.upper() in ("CALL", "BUY CE", "BULLISH")
    option_type = "CE" if is_bullish else "PE"

    if confidence == "HIGH":
        strike = atm
        moneyness = "ATM"
        reasoning = (
            f"High confidence {'bullish' if is_bullish else 'bearish'} → "
            f"ATM {option_type} {int(strike)} — maximum delta"
        )
    elif is_bullish:
        strike = psych["minor_above"]
        moneyness = "OTM"
        reasoning = (
            f"Bullish — OTM CE {int(strike)} targets "
            f"psychological resistance at {int(psych['minor_above'])}"
        )
    else:
        strike = psych["minor_below"]
        moneyness = "OTM"
        reasoning = (
            f"Bearish — OTM PE {int(strike)} targets "
            f"psychological support at {int(psych['minor_below'])}"
        )

    return {
        "option_type": option_type,
        "strike": int(strike),
        "moneyness": moneyness,
        "reasoning": reasoning,
        "atm": int(atm),
    }
