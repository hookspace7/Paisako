"""Authenticated follower configuration and trade approvals."""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth.dependencies import get_broker, get_current_user
from app.broker import BrokerClient
from app.services import follower_copy_service as service
from app.services.broker_account_service import build_account_overview
from app.services.trade_ledger_service import persist_trade_ledger, refresh_copy_marks, trade_ledger_overview

router = APIRouter()


def subscriber(user=Depends(get_current_user)):
    if user.get("role") != "subscriber":
        raise HTTPException(status_code=403, detail="A subscriber account is required.")
    return user["app_user_id"]


class CopySettings(BaseModel):
    copy_mode: Literal["MANUAL", "AUTO"] = "AUTO"
    execution_mode: Literal["PAPER", "LIVE"] = "PAPER"
    copy_enabled: bool = True
    match_host_quantity: Optional[bool] = None
    copy_quantity: int = Field(default=1, ge=1, le=1000)
    max_daily_orders: int = Field(default=5, ge=1, le=100)
    max_slippage_pct: float = Field(default=0.5, ge=0.01, le=5, allow_inf_nan=False)


@router.get("/desk")
def desk(user_id=Depends(subscriber)):
    return service.follower_overview(user_id)


@router.get("/trades")
def trades(user_id=Depends(subscriber)):
    try:
        pricing = refresh_copy_marks(user_id)
    except Exception:
        pricing = {
            "status": "STALE", "source": "STORED", "symbolsUpdated": 0, "updatedAt": None,
            "message": "Live prices could not be refreshed. Showing the latest saved trade results.",
        }
    return {**trade_ledger_overview(user_id), "copyEvents": service.follower_overview(user_id)["events"], "pricing": pricing}


@router.post("/trades/sync")
def sync_trades(user_id=Depends(subscriber), broker: BrokerClient = Depends(get_broker)):
    try:
        overview = build_account_overview(broker, user_id)
        symbols = {
            event["copy_symbol"] for event in service.follower_overview(user_id)["events"]
            if event["status"] in ("PAPER_EXECUTED", "EXECUTED", "PARTIAL", "SUBMITTED")
        }
        marks = {}
        if symbols:
            keys = ["DELTA:" + symbol.removeprefix("DELTA:") for symbol in symbols]
            try:
                quotes = broker.quote(keys)
                marks = {key: (quotes.get(key) or {}).get("last_price") for key in keys}
            except Exception:
                marks = {}
        persist_trade_ledger(
            user_id,
            overview["broker"],
            None if (overview.get("errors") or {}).get("positions") else overview["positions"],
            overview["trades"],
            overview["orders"],
            marks=marks,
            currency=overview["balances"]["currency"],
            mark_source="CONNECTED_BROKER_MARK",
        )
        pricing = {
            "status": "LIVE" if marks else "STALE",
            "source": "CONNECTED_BROKER_MARK" if marks else "STORED",
            "symbolsUpdated": len([value for value in marks.values() if value]),
            "updatedAt": trade_ledger_overview(user_id)["summary"]["lastPriceUpdate"],
        }
        return {**trade_ledger_overview(user_id), "copyEvents": service.follower_overview(user_id)["events"], "pricing": pricing}
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Trade data could not be synchronized with your broker.") from exc


@router.put("/hosts/{host_id}/settings")
def settings(host_id: str, body: CopySettings, user_id=Depends(subscriber)):
    try:
        service.update_settings(user_id, host_id, body.model_dump())
        return {"status": "SAVED"}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/pause")
def pause(user_id=Depends(subscriber)):
    service.pause_all(user_id)
    return {"status": "PAUSED"}


@router.post("/events/{event_id}/approve")
def approve(event_id: str, user_id=Depends(subscriber)):
    try:
        result = service.execute_signal(user_id, event_id)
        if result.get("status") in ("PAPER_EXECUTED", "EXECUTED", "PARTIAL"):
            try:
                result["pricing"] = refresh_copy_marks(user_id)
                result["trade"] = next(
                    (event for event in service.follower_overview(user_id)["events"] if event["id"] == event_id),
                    None,
                )
            except Exception:
                result["pricing"] = {"status": "STALE", "source": "SIGNAL_REFERENCE", "symbolsUpdated": 0}
        return result
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/events/{event_id}/skip")
def skip(event_id: str, user_id=Depends(subscriber)):
    try:
        return service.execute_signal(user_id, event_id, skip=True)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


class CloseCopyRequest(BaseModel):
    quantity: Optional[int] = Field(default=None, ge=1, le=1000)


@router.post("/copies/{event_id}/close")
def close_copy(event_id: str, body: Optional[CloseCopyRequest] = None, user_id=Depends(subscriber)):
    try:
        result = service.subscriber_close_copy(user_id, event_id, quantity=(body.quantity if body else None))
        if result.get("status") in ("PAPER_EXECUTED", "EXECUTED", "PARTIAL"):
            try:
                result["pricing"] = refresh_copy_marks(user_id)
                close_id = result.get("closeEventId", event_id)
                result["trade"] = next(
                    (event for event in service.follower_overview(user_id)["events"] if event["id"] == close_id),
                    None,
                )
            except Exception:
                result["pricing"] = {"status": "STALE", "source": "SIGNAL_REFERENCE", "symbolsUpdated": 0}
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
