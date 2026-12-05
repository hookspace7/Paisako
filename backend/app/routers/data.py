"""Data management endpoints — instrument refresh, historical data, F&O specs."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.auth.dependencies import get_broker
from app.broker import BrokerClient
from app.services import data_store, fno_rules, symbology

router = APIRouter()


# ---------------------------------------------------------------------------
# Instrument management
# ---------------------------------------------------------------------------

@router.post("/instruments/sync")
async def sync_instruments(broker: BrokerClient = Depends(get_broker)):
    """Fetch full instrument list and store in local DB."""
    try:
        raw = broker.instruments()
        count = symbology.upsert_instruments(raw)
        return {
            "status": "ok",
            "instruments_synced": count,
            "last_refreshed": symbology.last_refresh_time(),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/instruments/status")
async def instruments_status():
    """Check how many instruments are stored and when last refreshed."""
    return {
        "count": symbology.instrument_count(),
        "last_refreshed": symbology.last_refresh_time(),
    }


@router.get("/instruments/search")
async def search(
    q: str = Query(..., min_length=1),
    exchange: Optional[str] = Query(None),
    instrument_type: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
):
    """Search stored instruments by name or tradingsymbol."""
    results = symbology.search_instruments(q, exchange=exchange, instrument_type=instrument_type, limit=limit)
    return {"instruments": results}


@router.get("/instruments/{exchange}/{tradingsymbol}")
async def instrument_detail(exchange: str, tradingsymbol: str):
    """Get full instrument record."""
    inv = symbology.get_instrument(exchange.upper(), tradingsymbol.upper())
    if not inv:
        raise HTTPException(status_code=404, detail="Instrument not found in local store")
    return inv


# ---------------------------------------------------------------------------
# Derivatives / F&O
# ---------------------------------------------------------------------------

@router.get("/fno/specs")
async def fno_specs(underlying: Optional[str] = Query(None)):
    """List F&O contract specifications."""
    return {"specs": fno_rules.list_specs(underlying)}


@router.get("/fno/lot-size/{underlying}")
async def lot_size(underlying: str, segment: str = Query("NFO-OPT")):
    return {"underlying": underlying.upper(), "lot_size": fno_rules.get_lot_size(underlying, segment)}


@router.get("/fno/expiries/{underlying}")
async def expiries(underlying: str, segment: str = Query("NFO-OPT")):
    """Get expiry dates for an underlying from instruments table."""
    dates = symbology.get_expiry_dates(underlying, instrument_type="CE")
    return {"underlying": underlying.upper(), "expiries": dates}


@router.get("/fno/expiry-calendar/{underlying}")
async def expiry_calendar(
    underlying: str,
    segment: str = Query("NFO-OPT"),
    months: int = Query(3, ge=1, le=12),
):
    """Compute and return upcoming expiry calendar."""
    entries = fno_rules.build_expiry_calendar(underlying, segment, months=months)
    return {"underlying": underlying.upper(), "entries": entries}


@router.get("/fno/strikes/{underlying}")
async def strike_range(
    underlying: str,
    spot: float = Query(..., description="Current spot price"),
    n_each_side: int = Query(10, ge=1, le=50),
    segment: str = Query("NFO-OPT"),
):
    """Generate a symmetric range of valid strikes around spot."""
    strikes = fno_rules.strike_range(spot, underlying, n_each_side, segment)
    atm = fno_rules.atm_strike(spot, underlying, segment)
    return {
        "underlying": underlying.upper(),
        "atm_strike": atm,
        "strikes": strikes,
        "strike_interval": fno_rules.get_strike_interval(underlying, segment),
    }


@router.get("/fno/nearest-expiry/{underlying}")
async def nearest_expiry(underlying: str, segment: str = Query("NFO-OPT")):
    exp = fno_rules.nearest_expiry(underlying, segment)
    return {
        "underlying": underlying.upper(),
        "nearest_expiry": exp.isoformat() if exp else None,
    }


@router.get("/fno/derivatives/{underlying}")
async def derivatives(
    underlying: str,
    instrument_type: Optional[str] = Query(None, description="CE, PE, FUT"),
    expiry: Optional[str] = Query(None, description="ISO date"),
):
    """List derivative contracts for an underlying."""
    results = symbology.get_derivatives_for_underlying(underlying, instrument_type, expiry)
    return {"underlying": underlying.upper(), "count": len(results), "contracts": results[:200]}


# ---------------------------------------------------------------------------
# Historical data management
# ---------------------------------------------------------------------------

class FetchHistoricalBody(BaseModel):
    symbol: str = Field(..., description="e.g. NSE:RELIANCE or NIFTY 50")
    interval: str = Field("day")
    from_date: str = Field(..., description="YYYY-MM-DD")
    to_date: str = Field(..., description="YYYY-MM-DD")


@router.post("/historical/fetch")
async def fetch_historical(
    body: FetchHistoricalBody,
    broker: BrokerClient = Depends(get_broker),
):
    """Fetch historical data and store locally (gap-aware)."""
    try:
        result = data_store.fetch_and_store(
            broker, body.symbol, body.interval, body.from_date, body.to_date,
        )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/historical/query")
async def query_historical(
    symbol: str = Query(...),
    interval: str = Query("day"),
    from_date: str = Query(..., description="YYYY-MM-DD or YYYY-MM-DD HH:MM:SS"),
    to_date: str = Query(...),
):
    """Query locally stored candles (no broker call)."""
    norm = symbology.normalize_symbol(symbol)
    token = symbology.get_token_for_symbol(norm)
    if token is None:
        raise HTTPException(status_code=404, detail="Symbol not found")

    candles = data_store.query_candles(token, interval, from_date, to_date)
    return {"symbol": norm, "interval": interval, "count": len(candles), "candles": candles}


@router.get("/historical/stats")
async def storage_stats():
    """Summary of all stored historical data."""
    return data_store.storage_stats()


@router.get("/historical/range")
async def stored_range(
    symbol: str = Query(...),
    interval: str = Query("day"),
):
    """Check what date range is stored for a symbol/interval."""
    norm = symbology.normalize_symbol(symbol)
    token = symbology.get_token_for_symbol(norm)
    if token is None:
        raise HTTPException(status_code=404, detail="Symbol not found")
    r = data_store.stored_range(token, interval)
    return {
        "symbol": norm,
        "interval": interval,
        "earliest": r[0] if r else None,
        "latest": r[1] if r else None,
        "count": data_store.candle_count(token, interval),
    }
