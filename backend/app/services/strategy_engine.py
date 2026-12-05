"""
JSON rule-based strategy engine: multi-strategy evaluation, structured signals.
"""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple, Union

from app.services import indicator_service as ind


class ExecutionMode(str, Enum):
    SIGNAL_ONLY = "SIGNAL_ONLY"
    SEMI_AUTO = "SEMI_AUTO"
    FULL_AUTO = "FULL_AUTO"


def _user_key(access_token: str) -> str:
    return hashlib.sha256(access_token.encode()).hexdigest()[:16]


# --- Built-in example strategies (trend, breakout, reversal) ---

EXAMPLE_STRATEGIES: List[Dict[str, Any]] = [
    {
        "id": "builtin_trend_ema_vwap",
        "strategy_name": "High Confidence Trend",
        "summary": "Looks for an uptrend when shorter average is above longer average, price above typical day value, and momentum is positive.",
        "for_beginners": "Imagine three traffic lights that must all be green: (1) the fast average line is above the slow line — often read as short-term strength; (2) price is above VWAP — buyers have been in control on average today; (3) RSI above 50 — momentum is not weak. When all three align, the engine suggests a bullish (CALL) bias. This is not a guarantee of profit; markets can reverse quickly.",
        "chart_explanation": "On the chart: EMA 9 (fast) should sit above EMA 21 (slow). Price candles should mostly stay above the VWAP line. RSI is not drawn as a line here — see the indicator guide below.",
        "indicators_explained": [
            "EMA 9 & 21 — smooth averages of price; when the short one is on top, many traders read that as upward pressure.",
            "VWAP — volume-weighted average price for the session/day; price above it often means net buying vs that average.",
            "RSI — 0–100 scale; above 50 means recent up-moves outweighed down-moves in the lookback window.",
        ],
        "when_to_expect_signals": "More often in trending days; often quiet in tight sideways ranges (averages can cross often).",
        "risks": "False breakouts, late entries after a move, and gap opens can invalidate the picture. Always use stop-loss discipline.",
        "conditions": [
            {"left": "ema9", "operator": ">", "right": "ema21"},
            {"left": "price", "operator": ">", "right": "vwap"},
            {"left": "rsi", "operator": ">", "value": 50},
        ],
        "logic": "AND",
        "signal": "CALL",
        "discover_category": "swing",
        "timeframe_label": "Day",
        "badge": "Basic",
    },
    {
        "id": "builtin_breakout_bb",
        "strategy_name": "Bollinger Breakout Up",
        "summary": "Flags a possible strong move when price closes above the upper Bollinger band with heavier than usual volume.",
        "for_beginners": "Bollinger bands are like a rubber band around price. A close above the upper band can mean a surge in volatility or a breakout. The engine also checks that volume is above its recent average so the move isn’t just a thin, noisy tick. Signal is bullish (CALL) in this template — in real trading, context (trend vs range) matters.",
        "chart_explanation": "Turn on Bollinger bands: price punching the upper grey band with expanding candles often accompanies this pattern. Volume bars at the bottom should look larger than typical.",
        "indicators_explained": [
            "Bollinger upper/lower — based on a moving average ± volatility; breakouts can continue or ‘fail’ back inside the band.",
            "Volume vs average — confirms whether participation in the move is unusually high.",
        ],
        "when_to_expect_signals": "During earnings, news, or strong trend days; rarer in dead-quiet sessions.",
        "risks": "Many breakouts fail (bull trap). Tighten risk or wait for confirmation if you are unsure.",
        "conditions": [
            {"left": "price", "operator": ">", "right": "bb_upper"},
            {"left": "volume", "operator": ">", "right": "volume_avg"},
        ],
        "logic": "AND",
        "signal": "CALL",
        "discover_category": "intraday",
        "timeframe_label": "5 min – Day",
        "badge": "Basic",
    },
    {
        "id": "builtin_reversal_rsi",
        "strategy_name": "RSI Oversold Bounce",
        "summary": "Tries to catch a bounce after a dip: RSI is low (oversold) but price has not fully broken down below the lower band.",
        "for_beginners": "‘Oversold’ means the recent sell-off may have gone too far too fast — not that a low will always bounce. The extra check (price still above the lower Bollinger band) is meant to avoid the worst free-fall phases. This is a mean-reversion style idea and can be wrong if the trend is strongly down.",
        "chart_explanation": "Watch the lower Bollinger band as support and RSI conceptually below 35 (RSI panel isn’t on this chart — use the glossary).",
        "indicators_explained": [
            "RSI below 35 — aggressive short-term selling pressure; sometimes sets up a relief rally.",
            "Price above lower band — avoids signaling while price is still collapsing through the band.",
        ],
        "when_to_expect_signals": "After sharp pullbacks in indices or stocks, especially in range-bound regimes.",
        "risks": "Catching falling knives — in a crash, oversold can stay oversold. Position size and stops matter.",
        "conditions": [
            {"left": "rsi", "operator": "<", "value": 35},
            {"left": "price", "operator": ">", "right": "bb_lower"},
        ],
        "logic": "AND",
        "signal": "CALL",
        "discover_category": "swing",
        "timeframe_label": "Day",
        "badge": "Basic",
    },
    {
        "id": "builtin_smc_bullish",
        "strategy_name": "SMC Bullish Confluence",
        "summary": "Fires when SMC engine scores a BUY with confidence from structure, FVG, and order-flow alignment.",
        "for_beginners": "Smart Money Concepts look for fair value gaps, order blocks, and breaks of structure. This template triggers when the built-in SMC scorer says BUY with at least moderate confidence — not a guarantee.",
        "chart_explanation": "Enable SMC zones on the chart to see fair value gaps (FVG) and order blocks (OB). BOS markers show structure breaks.",
        "indicators_explained": [
            "smc_signal — composite BUY / SELL / WAIT from FVG, OB, BOS, sweeps, and order-flow proxy.",
            "smc_confidence — confluence score strength (higher = more factors aligned).",
        ],
        "when_to_expect_signals": "After impulsive moves, structure breaks, or price returning to an unfilled gap.",
        "risks": "SMC patterns fail in chop. Combine with risk management; OHLCV cannot see true order book flow.",
        "conditions": [
            {"left": "smc_signal", "operator": "==", "value": "BUY"},
            {"left": "smc_confidence", "operator": ">=", "value": 55},
        ],
        "logic": "AND",
        "signal": "CALL",
        "discover_category": "intraday",
        "timeframe_label": "5 min – 1h",
        "badge": "SMC",
    },
    {
        "id": "builtin_smc_bearish",
        "strategy_name": "SMC Bearish Confluence",
        "summary": "Fires when SMC engine scores a SELL with elevated confidence.",
        "for_beginners": "Mirror of the bullish SMC template for short bias or PUT ideas when structure turns down.",
        "chart_explanation": "Look for bearish FVG/OB zones and bearish BOS markers with SMC overlay enabled.",
        "indicators_explained": [
            "smc_signal — composite direction from structure and zones.",
            "smc_confidence — how many bearish factors aligned.",
        ],
        "when_to_expect_signals": "After sell-side liquidity grabs or breaks below swing lows.",
        "risks": "Bearish SMC in a strong bull trend often fails. Size positions carefully.",
        "conditions": [
            {"left": "smc_signal", "operator": "==", "value": "SELL"},
            {"left": "smc_confidence", "operator": ">=", "value": 55},
        ],
        "logic": "AND",
        "signal": "PUT",
        "discover_category": "intraday",
        "timeframe_label": "5 min – 1h",
        "badge": "SMC",
    },
    {
        "id": "builtin_pcr_bearish",
        "strategy_name": "Elevated PCR Caution",
        "summary": "Combines very high put–call open interest ratio with strong RSI — a cautious bearish (PUT) template for options traders.",
        "for_beginners": "PCR compares put open interest to call open interest. Very high PCR can mean heavy put hedging or bearish positioning — it is **not** a simple buy/sell rule; interpretation varies by market. Here the engine also requires RSI above 65, i.e. the market has already rallied and may be stretched. The output is a **caution / bearish bias** signal, not advice to trade aggressively.",
        "chart_explanation": "PCR isn’t a chart line — it comes from the option chain. Mentally pair this with price extended above averages and elevated RSI.",
        "indicators_explained": [
            "PCR — puts ÷ calls (OI). High values can indicate fear/hedging; context (Expiry, events) changes meaning.",
            "RSI above 65 — indicates strong recent gains; combined with extreme PCR, template flags potential exhaustion risk.",
        ],
        "when_to_expect_signals": "Around expiries, event days, or after a long rally when option positioning is skewed.",
        "risks": "PCR can stay high in bull markets (persistent hedging). Do not use PCR alone for decisions.",
        "conditions": [
            {"left": "pcr", "operator": ">", "value": 1.2},
            {"left": "rsi", "operator": ">", "value": 65},
        ],
        "logic": "AND",
        "signal": "PUT",
        "discover_category": "options",
        "timeframe_label": "Day",
        "badge": "Basic",
    },
]

# user_id -> list of strategy dicts (same schema + optional enabled)
_user_strategy_library: Dict[str, List[Dict[str, Any]]] = {}
_user_runtime: Dict[str, Dict[str, Any]] = {}  # user_key -> { execution_mode, enabled_ids, last_signals }

_TRADE_SYM_UNSET = object()


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def save_user_strategy(access_token: str, strategy: Dict[str, Any]) -> Dict[str, Any]:
    uk = _user_key(access_token)
    if "id" not in strategy:
        strategy["id"] = f"usr_{uuid.uuid4().hex[:12]}"
    lst = _user_strategy_library.setdefault(uk, [])
    replaced = False
    for i, s in enumerate(lst):
        if s.get("id") == strategy["id"]:
            lst[i] = strategy
            replaced = True
            break
    if not replaced:
        lst.append(strategy)
    return strategy


def list_user_strategies(access_token: str) -> List[Dict[str, Any]]:
    uk = _user_key(access_token)
    return list(_user_strategy_library.get(uk, []))


def delete_user_strategy(access_token: str, strategy_id: str) -> bool:
    uk = _user_key(access_token)
    lst = _user_strategy_library.get(uk)
    if not lst:
        return False
    n = len(lst)
    _user_strategy_library[uk] = [s for s in lst if s.get("id") != strategy_id]
    return len(_user_strategy_library[uk]) < n


def get_runtime_config(access_token: str) -> Dict[str, Any]:
    uk = _user_key(access_token)
    r = _user_runtime.setdefault(
        uk,
        {
            "execution_mode": ExecutionMode.SIGNAL_ONLY.value,
            "enabled_strategy_ids": [],
            "use_builtin": True,
            "auto_trade_quantity": 1,
            "auto_product": "MIS",
            "trade_symbol": None,
        },
    )
    return dict(r)


def set_runtime_config(
    access_token: str,
    execution_mode: Optional[str] = None,
    enabled_strategy_ids: Optional[List[str]] = None,
    use_builtin: Optional[bool] = None,
    auto_trade_quantity: Optional[int] = None,
    auto_product: Optional[str] = None,
    trade_symbol: Any = _TRADE_SYM_UNSET,
) -> Dict[str, Any]:
    uk = _user_key(access_token)
    r = _user_runtime.setdefault(
        uk,
        {
            "execution_mode": ExecutionMode.SIGNAL_ONLY.value,
            "enabled_strategy_ids": [],
            "use_builtin": True,
            "auto_trade_quantity": 1,
            "auto_product": "MIS",
            "trade_symbol": None,
        },
    )
    if execution_mode is not None:
        r["execution_mode"] = execution_mode
    if enabled_strategy_ids is not None:
        r["enabled_strategy_ids"] = enabled_strategy_ids
    if use_builtin is not None:
        r["use_builtin"] = use_builtin
    if auto_trade_quantity is not None:
        r["auto_trade_quantity"] = max(1, int(auto_trade_quantity))
    if auto_product is not None:
        r["auto_product"] = auto_product
    if trade_symbol is not _TRADE_SYM_UNSET:
        if trade_symbol is None:
            r["trade_symbol"] = None
        else:
            r["trade_symbol"] = str(trade_symbol).strip() or None
    return dict(r)


def _resolve_value(key: str, ctx: Dict[str, Any], price: float) -> Optional[float]:
    if key == "price":
        return float(price)
    if key == "volume":
        v = ctx.get("last_volume")
        return float(v) if v is not None else None
    v = ctx.get(key)
    if v is not None and isinstance(v, (int, float)):
        return float(v)
    if v is not None and isinstance(v, bool):
        return float(v)
    return None


def _resolve_ctx_value(key: str, ctx: Dict[str, Any], price: float) -> Any:
    if key == "price":
        return float(price)
    if key in ctx:
        return ctx[key]
    return None


def _compare(op: str, a: Optional[float], b: Optional[float]) -> bool:
    if a is None or b is None:
        return False
    if op == ">":
        return a > b
    if op == ">=":
        return a >= b
    if op == "<":
        return a < b
    if op == "<=":
        return a <= b
    if op == "==":
        return abs(a - b) < 1e-9
    return False


def _eval_condition(
    cond: Dict[str, Any],
    ctx: Dict[str, Any],
    price: float,
    series: Dict[str, List[Optional[float]]],
) -> bool:
    op = (cond.get("operator") or "").strip()
    left_key = cond.get("left")
    if cond.get("crosses_above"):
        a = cond["crosses_above"].get("a")
        b = cond["crosses_above"].get("b")
        sa = series.get(a) or []
        sb = series.get(b) or []
        if len(sa) < 2 or len(sb) < 2:
            return False
        a0, a1 = sa[-2], sa[-1]
        b0, b1 = sb[-2], sb[-1]
        if None in (a0, a1, b0, b1):
            return False
        return a0 <= b0 and a1 > b1
    if cond.get("crosses_below"):
        a = cond["crosses_below"].get("a")
        b = cond["crosses_below"].get("b")
        sa = series.get(a) or []
        sb = series.get(b) or []
        if len(sa) < 2 or len(sb) < 2:
            return False
        a0, a1 = sa[-2], sa[-1]
        b0, b1 = sb[-2], sb[-1]
        if None in (a0, a1, b0, b1):
            return False
        return a0 >= b0 and a1 < b1

    if "value" in cond:
        raw_rhs = cond["value"]
        if op == "==" and isinstance(raw_rhs, str):
            lhs = _resolve_ctx_value(str(left_key), ctx, price)
            return str(lhs or "").upper() == str(raw_rhs).upper()
        lhs = _resolve_value(str(left_key), ctx, price)
        rhs = float(raw_rhs)
        return _compare(op, lhs, rhs)

    right_ref = cond.get("right")
    if right_ref is not None:
        lhs = _resolve_value(str(left_key), ctx, price)
        rhs = _resolve_value(str(right_ref), ctx, price)
        return _compare(op, lhs, rhs)
    return False


def _aggregate(results: List[bool], logic: str) -> bool:
    if not results:
        return False
    logic = (logic or "AND").upper()
    if logic == "OR":
        return any(results)
    return all(results)


def build_context_from_candles(
    candles: List[dict],
    *,
    live_price: float,
    option_summary: Optional[Dict[str, Any]] = None,
) -> Tuple[Dict[str, Any], Dict[str, List[Optional[float]]]]:
    """candles: Kite-style {date, open, high, low, close, volume?}"""
    closes = [float(c["close"]) for c in candles]
    highs = [float(c["high"]) for c in candles]
    lows = [float(c["low"]) for c in candles]
    vols = [float(c.get("volume") or 0) for c in candles]

    snap = ind.compute_indicator_snapshot(closes, highs, lows, vols)
    snap["pcr"] = None
    if option_summary and option_summary.get("pcr") is not None:
        try:
            snap["pcr"] = float(option_summary["pcr"])
        except (TypeError, ValueError):
            pass
    snap["last_volume"] = vols[-1] if vols else None

    if len(candles) >= 10:
        try:
            from app.services.smc_service import analyze_smc, smc_strategy_context
            snap.update(smc_strategy_context(analyze_smc(candles)))
        except Exception:
            snap.setdefault("smc_signal", "WAIT")
            snap.setdefault("smc_bias", "neutral")
            snap.setdefault("smc_confidence", 0)

    ema9_s = ind.ema(closes, 9)
    ema21_s = ind.ema(closes, 21)
    rsi_s = ind.rsi(closes, 14)
    _, bb_u, bb_l = ind.bollinger(closes, 20, 2.0)
    vw = ind.vwap_from_bars(highs, lows, closes, vols)
    vol_avg_s = ind.volume_sma(vols, 20)

    series = {
        "ema9": ema9_s,
        "ema21": ema21_s,
        "rsi": rsi_s,
        "bb_upper": bb_u,
        "bb_lower": bb_l,
        "vwap": vw,
        "price": [float(x) for x in closes],
        "volume_avg": vol_avg_s,
    }
    return snap, series


def evaluate_strategy(
    strategy: Dict[str, Any],
    ctx: Dict[str, Any],
    price: float,
    series: Dict[str, List[Optional[float]]],
) -> Tuple[bool, float, List[bool]]:
    conds = strategy.get("conditions") or []
    logic = strategy.get("logic", "AND")
    parts: List[bool] = []
    for c in conds:
        parts.append(_eval_condition(c, ctx, price, series))
    ok = _aggregate(parts, logic)
    conf = (sum(1 for p in parts if p) / len(parts) * 100) if parts else 0.0
    return ok, conf, parts


def _strategies_for_user(access_token: str) -> List[Dict[str, Any]]:
    cfg = get_runtime_config(access_token)
    enabled = set(cfg.get("enabled_strategy_ids") or [])
    all_s: List[Dict[str, Any]] = []
    if cfg.get("use_builtin", True):
        all_s.extend(EXAMPLE_STRATEGIES)
    all_s.extend(list_user_strategies(access_token))
    if not enabled:
        return all_s
    return [s for s in all_s if s.get("id") in enabled]


def run_evaluation(
    access_token: str,
    symbol: str,
    live_price: float,
    candles: List[dict],
    option_summary: Optional[Dict[str, Any]] = None,
    *,
    risk_profile_for_levels: Any = None,
) -> List[Dict[str, Any]]:
    """
    Evaluate all active strategies for user. Returns list of signal dicts (structured).
    """
    from app.services.risk_engine import RiskProfile, dynamic_sl_target

    if not candles or live_price is None:
        return []
    ctx, series = build_context_from_candles(candles, live_price=live_price, option_summary=option_summary)
    strategies = _strategies_for_user(access_token)
    mode = get_runtime_config(access_token).get("execution_mode", ExecutionMode.SIGNAL_ONLY.value)
    profile = risk_profile_for_levels or RiskProfile.MODERATE

    out: List[Dict[str, Any]] = []
    for st in strategies:
        ok, conf, _ = evaluate_strategy(st, ctx, live_price, series)
        if not ok:
            continue
        sig_type = (st.get("signal") or "CALL").upper()
        if sig_type in ("SELL",):
            sig_type = "PUT"
        side = "CALL" if sig_type in ("CALL", "BUY") else "PUT"
        sl, tg = dynamic_sl_target(float(live_price), side, profile)

        out.append(
            {
                "symbol": symbol,
                "signal": sig_type if sig_type in ("CALL", "PUT", "SELL") else "CALL",
                "entry": round(float(live_price), 2),
                "stop_loss": sl,
                "target": tg,
                "confidence": round(min(100.0, conf), 1),
                "strategy": st.get("strategy_name") or st.get("id"),
                "strategy_id": st.get("id"),
                "mode": mode,
                "timestamp": _utc_iso(),
                "indicators_snapshot": {k: v for k, v in ctx.items() if v is not None},
            }
        )

    # Priority: highest confidence first (bonus multi-strategy)
    out.sort(key=lambda x: -x.get("confidence", 0))
    return out


def to_ws_payload(signal: Dict[str, Any]) -> Dict[str, Any]:
    return {"type": "strategy_signal", "data": signal}
