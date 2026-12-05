"""Option chain aggregation: OI, PCR — uses broker quote batching."""
from __future__ import annotations

from typing import Any, Dict, List, Optional, TYPE_CHECKING

if TYPE_CHECKING:
    from app.broker import BrokerClient

OPTION_EXCHANGES = ("NFO", "BFO", "MCX", "CDS")

UNDERLYING_INDEX_MAP = {
    "NIFTY": "NSE:NIFTY 50",
    "NIFTY50": "NSE:NIFTY 50",
    "BANKNIFTY": "NSE:NIFTY BANK",
    "BANKEX": "NSE:NIFTY BANK",
    "SENSEX": "BSE:SENSEX",
    "SENSEX50": "BSE:SENSEX",
    "FINNIFTY": "NSE:NIFTY FIN SERVICE",
    "MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
}

UNDERLYING_FILTER_ALIASES = {
    "BANKNIFTY": ("BANKEX", "BANKNIFTY"),
    "BANKEX": ("BANKEX",),
    "NIFTY": ("NIFTY",),
    "SENSEX50": ("SENSEX50",),
    "SENSEX": ("SENSEX", "SENSEX50"),
    "FINNIFTY": ("FINNIFTY",),
    "MIDCPNIFTY": ("MIDCPNIFTY",),
}


def _batch_quote_keys(broker: "BrokerClient", keys: List[str], chunk: int = 400) -> Dict[str, Any]:
    merged: Dict[str, Any] = {}
    for i in range(0, len(keys), chunk):
        part = keys[i : i + chunk]
        try:
            q = broker.quote(part)
            if q:
                merged.update(q)
        except Exception:
            continue
    return merged


def build_option_chain_summary(
    broker: "BrokerClient",
    underlying: str,
    max_strikes: int = 15,
) -> Dict[str, Any]:
    """
    Summarise nearest strikes for an index underlying: total Call OI, Put OI, PCR.
    `underlying`: e.g. NIFTY, BANKNIFTY, SENSEX (matches instrument name field).
    """
    und = underlying.upper().replace(" ", "")
    aliases = UNDERLYING_FILTER_ALIASES.get(und, (und,))

    instruments: List[Dict[str, Any]] = []
    for ex in OPTION_EXCHANGES:
        try:
            rows = broker.instruments(ex)
        except Exception:
            continue
        for inv in rows:
            itype = (inv.get("instrument_type") or "").upper()
            if itype not in ("CE", "PE"):
                continue
            name = (inv.get("name") or "").upper()
            if not any(a in name for a in aliases):
                continue
            strike = inv.get("strike")
            try:
                sf = float(strike) if strike is not None else None
            except (TypeError, ValueError):
                sf = None
            if sf is None:
                continue
            instruments.append(
                {
                    "exchange": inv.get("exchange"),
                    "tradingsymbol": inv.get("tradingsymbol"),
                    "instrument_type": itype,
                    "strike": sf,
                    "expiry": str(inv.get("expiry", "")),
                }
            )

    if not instruments:
        return {
            "underlying": underlying,
            "put_oi": 0,
            "call_oi": 0,
            "pcr": None,
            "strikes_used": 0,
            "underlying_ltp": None,
            "details": [],
        }

    expiries = sorted({i["expiry"] for i in instruments if i.get("expiry")})
    near_exp = expiries[0] if expiries else None
    if near_exp:
        instruments = [i for i in instruments if i["expiry"] == near_exp]

    idx_key = UNDERLYING_INDEX_MAP.get(und)
    spot = None
    if idx_key:
        try:
            qd = broker.quote(idx_key)
            if idx_key in (qd or {}):
                spot = qd[idx_key].get("last_price")
        except Exception:
            pass

    strikes = sorted({i["strike"] for i in instruments})
    if spot is not None and strikes:
        strikes.sort(key=lambda s: abs(s - float(spot)))
        chosen = set(strikes[:max_strikes])
        instruments = [i for i in instruments if i["strike"] in chosen]
    elif strikes:
        mid = len(strikes) // 2
        lo = max(0, mid - max_strikes // 2)
        chosen = set(strikes[lo : lo + max_strikes])
        instruments = [i for i in instruments if i["strike"] in chosen]

    keys = [f"{i['exchange']}:{i['tradingsymbol']}" for i in instruments]
    quotes = _batch_quote_keys(broker, keys)

    put_oi = 0.0
    call_oi = 0.0
    details: List[Dict[str, Any]] = []

    for i in instruments:
        k = f"{i['exchange']}:{i['tradingsymbol']}"
        q = quotes.get(k) or {}
        oi = float(q.get("oi") or 0)
        if i["instrument_type"] == "PE":
            put_oi += oi
        else:
            call_oi += oi
        details.append(
            {
                "key": k,
                "strike": i["strike"],
                "type": i["instrument_type"],
                "oi": oi,
                "ltp": q.get("last_price"),
                "expiry": i["expiry"],
            }
        )

    pcr = (put_oi / call_oi) if call_oi > 0 else (float("inf") if put_oi > 0 else None)

    return {
        "underlying": und,
        "expiry": near_exp,
        "put_oi": int(put_oi),
        "call_oi": int(call_oi),
        "pcr": round(pcr, 4) if pcr is not None and pcr != float("inf") else (999.0 if pcr == float("inf") else None),
        "strikes_used": len({d["strike"] for d in details}),
        "underlying_ltp": spot,
        "details": details[: 80],
    }


def build_option_chain_table(
    broker: "BrokerClient",
    underlying: str,
    expiry: Optional[str] = None,
    max_strikes: int = 20,
) -> Dict[str, Any]:
    """
    Full option chain table grouped by strike with CE/PE side-by-side.
    Returns {strikes: [{strike, ce_ltp, ce_oi, ce_key, pe_ltp, pe_oi, pe_key, ...}], expiries, spot, ...}.
    """
    und = underlying.upper().replace(" ", "")
    aliases = UNDERLYING_FILTER_ALIASES.get(und, (und,))

    all_instruments: List[Dict[str, Any]] = []
    for ex in OPTION_EXCHANGES:
        try:
            rows = broker.instruments(ex)
        except Exception:
            continue
        for inv in rows:
            itype = (inv.get("instrument_type") or "").upper()
            if itype not in ("CE", "PE"):
                continue
            name = (inv.get("name") or "").upper()
            if not any(a in name for a in aliases):
                continue
            strike = inv.get("strike")
            try:
                sf = float(strike) if strike is not None else None
            except (TypeError, ValueError):
                sf = None
            if sf is None:
                continue
            all_instruments.append({
                "exchange": inv.get("exchange"),
                "tradingsymbol": inv.get("tradingsymbol"),
                "instrument_type": itype,
                "strike": sf,
                "expiry": str(inv.get("expiry", "")),
                "lot_size": inv.get("lot_size", 1),
            })

    if not all_instruments:
        return {"underlying": und, "spot": None, "expiries": [], "expiry": None,
                "strikes": [], "lot_size": 1}

    # Collect available expiries
    from datetime import date as _date
    today = _date.today().isoformat()
    expiries = sorted({i["expiry"] for i in all_instruments if i.get("expiry") and i["expiry"] >= today})
    selected_expiry = expiry if expiry and expiry in expiries else (expiries[0] if expiries else None)

    if selected_expiry:
        instruments = [i for i in all_instruments if i["expiry"] == selected_expiry]
    else:
        instruments = all_instruments

    # Spot price
    idx_key = UNDERLYING_INDEX_MAP.get(und)
    spot = None
    if idx_key:
        try:
            qd = broker.quote(idx_key)
            if idx_key in (qd or {}):
                spot = qd[idx_key].get("last_price")
        except Exception:
            pass

    # Filter to nearest strikes around spot
    strikes = sorted({i["strike"] for i in instruments})
    if spot is not None and strikes:
        strikes.sort(key=lambda s: abs(s - float(spot)))
        chosen = set(strikes[:max_strikes])
        instruments = [i for i in instruments if i["strike"] in chosen]
    elif strikes:
        mid = len(strikes) // 2
        lo = max(0, mid - max_strikes // 2)
        chosen = set(strikes[lo: lo + max_strikes])
        instruments = [i for i in instruments if i["strike"] in chosen]

    # Batch quote
    keys = [f"{i['exchange']}:{i['tradingsymbol']}" for i in instruments]
    quotes = _batch_quote_keys(broker, keys)

    # Group by strike
    strike_map: Dict[float, Dict[str, Any]] = {}
    lot_size = 1
    for i in instruments:
        k = f"{i['exchange']}:{i['tradingsymbol']}"
        q = quotes.get(k) or {}
        sf = i["strike"]
        if sf not in strike_map:
            strike_map[sf] = {"strike": sf}
        side = "ce" if i["instrument_type"] == "CE" else "pe"
        strike_map[sf][f"{side}_ltp"] = q.get("last_price")
        strike_map[sf][f"{side}_oi"] = float(q.get("oi") or 0)
        strike_map[sf][f"{side}_key"] = k
        strike_map[sf][f"{side}_tradingsymbol"] = i["tradingsymbol"]
        strike_map[sf][f"{side}_exchange"] = i["exchange"]
        strike_map[sf][f"{side}_change"] = q.get("net_change")
        if i.get("lot_size") and int(i["lot_size"]) > 1:
            lot_size = int(i["lot_size"])

    result_strikes = sorted(strike_map.values(), key=lambda x: x["strike"])

    # Mark ATM
    if spot is not None:
        for s in result_strikes:
            s["is_atm"] = abs(s["strike"] - spot) == min(abs(r["strike"] - spot) for r in result_strikes)
    else:
        for s in result_strikes:
            s["is_atm"] = False

    return {
        "underlying": und,
        "spot": spot,
        "expiries": expiries[:12],
        "expiry": selected_expiry,
        "strikes": result_strikes,
        "lot_size": lot_size,
    }
