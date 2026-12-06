"""Account info, profile settings, and broker connections."""
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from typing import Literal
from app.services.user_service import update_trading_mode

from app.auth.dependencies import get_broker, get_current_user
from app.auth.session import get_session_payload, set_app_session
from app.broker import BrokerClient
from app.services.broker_account_service import build_account_overview
from app.services.user_service import account_settings, complete_onboarding, disconnect_broker, update_account_preferences, update_account_profile

router = APIRouter()


class ProfileSettings(BaseModel):
    full_name: str = Field(min_length=1, max_length=120)
    country: str = Field(default="", max_length=80)
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=80)


class AccountPreferences(BaseModel):
    default_allocation_pct: float = Field(default=25, ge=1, le=100, allow_inf_nan=False)
    max_daily_loss: float = Field(default=500, ge=0, le=10_000_000, allow_inf_nan=False)
    auto_pause_drawdown_pct: float = Field(default=15, ge=0, le=100, allow_inf_nan=False)
    slippage_tolerance_pct: float = Field(default=0.5, ge=0.01, le=10, allow_inf_nan=False)
    notify_trade_executions: bool = True
    notify_price_alerts: bool = True
    notify_copy_updates: bool = True
    notify_marketing: bool = False


@router.get("/settings")
def settings(user=Depends(get_current_user)):
    return account_settings(user["app_user_id"])


@router.put("/settings/profile")
def save_profile(body: ProfileSettings, user=Depends(get_current_user)):
    try:
        return {"profile": update_account_profile(user["app_user_id"], full_name=body.full_name,
            country=body.country, timezone_name=body.timezone)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/onboarding/complete")
def finish_onboarding(user=Depends(get_current_user)):
    complete_onboarding(user["app_user_id"])
    return {"onboarding_complete": True}


@router.put("/settings/preferences")
def save_preferences(body: AccountPreferences, user=Depends(get_current_user)):
    return {"preferences": update_account_preferences(user["app_user_id"], body.model_dump())}


@router.delete("/brokers/{broker_code}")
def unlink_broker(broker_code: str, request: Request, response: Response, user=Depends(get_current_user)):
    payload = get_session_payload(request) or {}
    if broker_code.upper() in ("KITE", "ZERODHA") and payload.get("broker") == "kite" and payload.get("access_token"):
        try:
            from app.broker.kite.auth import logout
            logout(payload["access_token"])
        except Exception:
            pass
    try:
        removed = disconnect_broker(user["app_user_id"], broker_code)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="This broker connection is not active.")
    set_app_session(response, user_id=user["app_user_id"], role=user["role"], user_name=user["user_name"])
    return {"status": "DISCONNECTED", "broker": broker_code.upper()}


@router.get("/profile")
async def get_profile(broker: BrokerClient = Depends(get_broker)):
    """Get user profile."""
    try:
        profile = broker.profile()
        return profile
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/margins")
async def get_margins(segment: str = None, broker: BrokerClient = Depends(get_broker)):
    """Get margins/funds for equity or commodity segment."""
    try:
        margins = broker.margins(segment)
        return margins
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/holdings")
async def get_holdings(broker: BrokerClient = Depends(get_broker)):
    """Get equity holdings."""
    try:
        holdings = broker.holdings()
        return {"holdings": holdings}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/positions")
async def get_positions(broker: BrokerClient = Depends(get_broker)):
    """Get open positions (intraday + overnight)."""
    try:
        positions = broker.positions()
        return {"positions": positions}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/overview")
def account_overview(request: Request, broker: BrokerClient = Depends(get_broker)):
    """Profile, wallets, open positions, fills, and P&L from the linked broker."""
    payload = get_session_payload(request) or {}
    user_id = str(payload["app_user_id"]) if payload.get("app_user_id") else None
    try:
        return build_account_overview(broker, user_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class TradingModeSettings(BaseModel):
    trading_mode: Literal["AUTOMATED", "MANUAL", "COPY"]


@router.put("/settings/trading-mode")
def save_trading_mode(body: TradingModeSettings, user=Depends(get_current_user)):
    try:
        return {"user": update_trading_mode(user["app_user_id"], body.trading_mode)}
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
