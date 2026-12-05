"""
Per-session risk management: profiles, daily limits, kill switch.
Keyed by user hash (same pattern as signal_service).
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional, Tuple


class RiskProfile(str, Enum):
    CONSERVATIVE = "CONSERVATIVE"
    MODERATE = "MODERATE"
    AGGRESSIVE = "AGGRESSIVE"


@dataclass
class RiskLimits:
    max_trades_per_day: int = 20
    max_loss_inr_per_day: float = 50_000.0
    sl_pct_default: float = 0.5
    target_pct_default: float = 1.0


PROFILE_LIMITS: Dict[RiskProfile, RiskLimits] = {
    RiskProfile.CONSERVATIVE: RiskLimits(max_trades_per_day=5, max_loss_inr_per_day=15_000, sl_pct_default=0.35, target_pct_default=0.7),
    RiskProfile.MODERATE: RiskLimits(max_trades_per_day=15, max_loss_inr_per_day=50_000, sl_pct_default=0.5, target_pct_default=1.0),
    RiskProfile.AGGRESSIVE: RiskLimits(max_trades_per_day=40, max_loss_inr_per_day=150_000, sl_pct_default=0.75, target_pct_default=1.5),
}


def _user_key(access_token: str) -> str:
    return hashlib.sha256(access_token.encode()).hexdigest()[:16]


def _today_ist_key() -> str:
    # Simple UTC date bucket; for production use Asia/Kolkata
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


@dataclass
class UserRiskState:
    profile: RiskProfile = RiskProfile.MODERATE
    trades_today: int = 0
    realized_pnl_today: float = 0.0
    day_key: str = ""
    kill_switch: bool = False
    kill_reason: str = ""
    consecutive_losses: int = 0
    trade_results: List[str] = field(default_factory=list)  # "W" or "L"


_user_risk: Dict[str, UserRiskState] = {}


def get_or_create_state(access_token: str) -> UserRiskState:
    uk = _user_key(access_token)
    st = _user_risk.get(uk)
    day = _today_ist_key()
    if st is None:
        st = UserRiskState(day_key=day)
        _user_risk[uk] = st
    if st.day_key != day:
        st.day_key = day
        st.trades_today = 0
        st.realized_pnl_today = 0.0
        st.kill_switch = False
        st.kill_reason = ""
    return st


def set_profile(access_token: str, profile: RiskProfile) -> UserRiskState:
    st = get_or_create_state(access_token)
    st.profile = profile
    return st


def record_trade_opened(access_token: str) -> None:
    st = get_or_create_state(access_token)
    st.trades_today += 1


def record_realized_pnl(access_token: str, pnl_inr: float) -> None:
    st = get_or_create_state(access_token)
    st.realized_pnl_today += pnl_inr

    if pnl_inr < 0:
        st.consecutive_losses += 1
        st.trade_results.append("L")
    else:
        st.consecutive_losses = 0
        st.trade_results.append("W")

    lim = PROFILE_LIMITS.get(st.profile, PROFILE_LIMITS[RiskProfile.MODERATE])
    if st.realized_pnl_today <= -abs(lim.max_loss_inr_per_day):
        st.kill_switch = True
        st.kill_reason = "Max daily loss breached"
    elif st.consecutive_losses >= 3:
        st.kill_switch = True
        st.kill_reason = f"{st.consecutive_losses} consecutive losses — auto-stopped"


def check_order_allowed(
    access_token: str,
    quantity: int,
    estimated_price: float,
    *,
    skip_kill_check: bool = False,
) -> Tuple[bool, str]:
    """
    Returns (allowed, reason_if_blocked).
    """
    st = get_or_create_state(access_token)
    if st.kill_switch and not skip_kill_check:
        return False, st.kill_reason or "Kill switch active"
    lim = PROFILE_LIMITS.get(st.profile, PROFILE_LIMITS[RiskProfile.MODERATE])
    if st.trades_today >= lim.max_trades_per_day:
        return False, "Max trades per day reached"
    if quantity < 1:
        return False, "Invalid quantity"
    if estimated_price <= 0:
        return True, ""
    return True, ""


def dynamic_sl_target(entry: float, side: str, profile: RiskProfile) -> Tuple[float, float]:
    """Returns (stop_loss, target) prices for long-style CALL; invert for short."""
    lim = PROFILE_LIMITS.get(profile, PROFILE_LIMITS[RiskProfile.MODERATE])
    sl_pct = lim.sl_pct_default / 100.0
    tp_pct = lim.target_pct_default / 100.0
    if side.upper() in ("CALL", "BUY"):
        sl = entry * (1 - sl_pct)
        tg = entry * (1 + tp_pct)
    else:
        sl = entry * (1 + sl_pct)
        tg = entry * (1 - tp_pct)
    return round(sl, 2), round(tg, 2)


def reset_kill_switch(access_token: str) -> None:
    st = get_or_create_state(access_token)
    st.kill_switch = False
    st.kill_reason = ""


def get_risk_snapshot(access_token: str) -> dict:
    st = get_or_create_state(access_token)
    lim = PROFILE_LIMITS.get(st.profile, PROFILE_LIMITS[RiskProfile.MODERATE])

    win_count = st.trade_results.count("W")
    loss_count = st.trade_results.count("L")
    total = win_count + loss_count

    return {
        "profile": st.profile.value,
        "trades_today": st.trades_today,
        "max_trades_per_day": lim.max_trades_per_day,
        "realized_pnl_today": st.realized_pnl_today,
        "max_loss_inr_per_day": lim.max_loss_inr_per_day,
        "kill_switch": st.kill_switch,
        "kill_reason": st.kill_reason,
        "consecutive_losses": st.consecutive_losses,
        "win_rate": round(win_count / total * 100, 1) if total > 0 else 0,
        "total_trades_completed": total,
    }
