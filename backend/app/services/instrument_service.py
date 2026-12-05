"""Instrument master - symbol to instrument_token mapping."""
import csv
import logging
from pathlib import Path
from typing import Optional, TYPE_CHECKING

if TYPE_CHECKING:
    from app.broker import BrokerClient

_logger = logging.getLogger(__name__)

CACHE_DIR = Path(__file__).resolve().parent.parent.parent / "cache"
INSTRUMENTS_CACHE = CACHE_DIR / "instruments.csv"

_instruments_cache: dict[str, dict[str, dict]] = {}

SYMBOL_ALIASES = {
    "NSE:NIFTY": "NSE:NIFTY 50",
    "NSE:NIFTYBANK": "NSE:NIFTY BANK",
    "NSE:MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
}


def _normalize_symbol(symbol: str) -> str:
    """Normalize symbol to exchange:tradingsymbol format."""
    symbol = symbol.strip()
    upper = symbol.upper()
    if ":" in upper:
        base = upper
    else:
        base = f"NSE:{upper}"
    return SYMBOL_ALIASES.get(base, base)


def normalize_symbol_for_broker(broker: "BrokerClient", symbol: str) -> str:
    """Normalize symbols without forcing Delta products into NSE notation."""
    symbol = symbol.strip()
    if getattr(broker, "broker_name", "") == "delta":
        if ":" in symbol:
            return symbol.upper()
        return f"DELTA:{symbol.upper()}"
    return _normalize_symbol(symbol)


def _broker_cache_key(broker: "BrokerClient") -> str:
    return getattr(broker, "broker_name", "kite") or "kite"


def _cache_file_for_broker(broker: "BrokerClient") -> Path:
    name = _broker_cache_key(broker)
    return CACHE_DIR / f"instruments_{name}.csv"


def load_instruments(broker: "BrokerClient") -> None:
    """Fetch instruments from broker and cache to disk, memory, and SQLite."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    broker_key = _broker_cache_key(broker)
    cache_file = _cache_file_for_broker(broker)
    raw = broker.instruments()
    records = raw if isinstance(raw, list) else []
    if records:
        def row_to_dict(r):
            d = dict(r)
            if "expiry" in d and hasattr(d["expiry"], "strftime"):
                d["expiry"] = str(d["expiry"])
            return d
        with open(cache_file, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=records[0].keys(), extrasaction="ignore")
            writer.writeheader()
            writer.writerows(row_to_dict(r) for r in records)
        if broker_key == "kite":
            with open(INSTRUMENTS_CACHE, "w", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(f, fieldnames=records[0].keys(), extrasaction="ignore")
                writer.writeheader()
                writer.writerows(row_to_dict(r) for r in records)

        try:
            from app.services.symbology import upsert_instruments
            upsert_instruments(records)
        except Exception:
            _logger.debug("Could not sync instruments to DB", exc_info=True)

    _instruments_cache[broker_key] = {}
    for inv in records:
        key = f"{inv.get('exchange', '')}:{inv.get('tradingsymbol', '')}"
        _instruments_cache[broker_key][key] = inv


# Keep old name as alias for backward compat
load_instruments_from_kite = load_instruments


def _load_from_cache_file(broker: "BrokerClient") -> None:
    """Load instruments from cached CSV if exists."""
    broker_key = _broker_cache_key(broker)
    cache_file = _cache_file_for_broker(broker)
    if not cache_file.exists():
        return
    with open(cache_file, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        _instruments_cache[broker_key] = {}
        for row in reader:
            key = f"{row.get('exchange', '')}:{row.get('tradingsymbol', '')}"
            _instruments_cache[broker_key][key] = row


def get_instrument_token(broker: "BrokerClient", symbol: str) -> Optional[int]:
    """Get instrument_token for symbol. Refreshes cache if empty."""
    broker_key = _broker_cache_key(broker)
    normalized = normalize_symbol_for_broker(broker, symbol)
    _load_from_cache_file(broker)
    if not _instruments_cache.get(broker_key):
        load_instruments(broker)
    inv = _instruments_cache.get(broker_key, {}).get(normalized)
    if inv:
        tok = inv.get("instrument_token")
        try:
            return int(tok)
        except (TypeError, ValueError):
            return None
    return None


def get_instrument_info(broker: "BrokerClient", symbol: str) -> Optional[dict]:
    """Get full instrument info for symbol."""
    broker_key = _broker_cache_key(broker)
    normalized = normalize_symbol_for_broker(broker, symbol)
    _load_from_cache_file(broker)
    if not _instruments_cache.get(broker_key):
        load_instruments(broker)
    return _instruments_cache.get(broker_key, {}).get(normalized)


def refresh_instruments(broker: "BrokerClient") -> None:
    """Force refresh instrument cache."""
    load_instruments(broker)
