"""
Walk-forward backtest: strategies evaluated bar-by-bar using only past data (no lookahead).

PCR-dependent rules cannot be replayed without historical option-chain OI — we refuse those backtests.
CALL strategies: long-only equity proxy. PUT strategies: short equity proxy (inverse PnL).
Costs: optional slippage (bps) and round-trip brokerage (% of notional per leg, split entry/exit).
"""
from __future__ import annotations

from typing import Any, Dict, List

from app.services.strategy_engine import build_context_from_candles, evaluate_strategy


def strategy_requires_pcr(strategy: Dict[str, Any]) -> bool:
    """True if any condition references PCR (not available in historical bar replay)."""
    for c in strategy.get("conditions") or []:
        if str(c.get("left", "")).lower().strip() == "pcr":
            return True
    return False


def _bar_ts(candle: dict) -> str:
    d = candle.get("date")
    if d is None:
        return ""
    if hasattr(d, "strftime"):
        return d.strftime("%Y-%m-%d %H:%M:%S")
    return str(d)


def _primary_signal(strategy: Dict[str, Any]) -> str:
    s = (strategy.get("signal") or "CALL").upper()
    if s in ("SELL",):
        return "PUT"
    return s if s in ("CALL", "PUT", "BUY") else "CALL"


def run_backtest(
    candles: List[dict],
    strategy: Dict[str, Any],
    initial_equity: float = 100_000.0,
    risk_per_trade_pct: float = 1.0,
    slippage_bps: float = 0.0,
    brokerage_pct_round_trip: float = 0.0,
    min_warmup_bars: int = 25,
) -> Dict[str, Any]:
    """
    Bar-by-bar simulation on bar close.

    - CALL/BUY: long when conditions pass; exit when conditions fail or forced at last bar.
    - PUT/SELL: short (inverse equity) when conditions pass; same exit rules.

    Equity updates only on closed trades (realized PnL including costs).
    """
    if strategy_requires_pcr(strategy):
        return {
            "supported": False,
            "error": "This strategy uses PCR (option-chain OI). Historical PCR is not available in backtest — use live evaluation or supply OI history.",
            "trades": 0,
            "trade_log": [],
        }

    if len(candles) < min_warmup_bars + 2:
        return {
            "supported": True,
            "error": f"Need at least {min_warmup_bars + 2} bars for this interval",
            "trades": 0,
            "trade_log": [],
        }

    primary = _primary_signal(strategy)
    is_short_bias = primary in ("PUT", "SELL")

    equity = float(initial_equity)
    peak = equity
    max_dd = 0.0
    wins = 0
    completed_trades = 0

    pos_qty = 0.0
    entry_px = 0.0
    entry_bar = -1
    trade_log: List[Dict[str, Any]] = []

    first_close = float(candles[min_warmup_bars]["close"])
    last_close = float(candles[-1]["close"])
    buy_hold_pct = ((last_close / first_close) - 1.0) * 100.0 if first_close > 0 else 0.0

    def _slip(price: float, qty: float) -> float:
        if slippage_bps <= 0 or qty == 0:
            return 0.0
        return abs(price * qty) * (slippage_bps / 10_000.0)

    def _brk_leg(price: float, qty: float) -> float:
        """Half of round-trip brokerage % applied per leg (entry and exit)."""
        if brokerage_pct_round_trip <= 0 or qty == 0:
            return 0.0
        return abs(price * qty) * (brokerage_pct_round_trip / 100.0) / 2.0

    def _close_position(exit_px: float, exit_bar_idx: int, exit_label: str) -> None:
        nonlocal equity, peak, max_dd, wins, completed_trades, pos_qty, entry_px, entry_bar
        qty = pos_qty
        slip_in = _slip(entry_px, qty)
        slip_out = _slip(exit_px, qty)
        br_in = _brk_leg(entry_px, qty)
        br_out = _brk_leg(exit_px, qty)
        if qty > 0:
            gross = qty * (exit_px - entry_px)
        else:
            gross = abs(qty) * (entry_px - exit_px)
        net = gross - slip_in - slip_out - br_in - br_out
        equity += net
        if net > 0:
            wins += 1
        completed_trades += 1
        trade_log.append(
            {
                "side": "LONG" if qty > 0 else "SHORT",
                "entry_time": _bar_ts(candles[entry_bar]),
                "exit_time": exit_label,
                "entry_price": round(entry_px, 4),
                "exit_price": round(exit_px, 4),
                "pnl": round(net, 2),
                "equity_after": round(equity, 2),
            }
        )
        pos_qty = 0.0
        entry_bar = -1
        peak = max(peak, equity)
        max_dd = max(max_dd, (peak - equity) / peak if peak else 0)

    n = len(candles)
    for i in range(min_warmup_bars, n):
        hist = candles[: i + 1]
        close_px = float(hist[-1]["close"])
        ctx, series = build_context_from_candles(hist, live_price=close_px, option_summary=None)
        ok, _, _ = evaluate_strategy(strategy, ctx, close_px, series)
        bar_label = _bar_ts(hist[-1])

        # Close when setup breaks (after at least one bar in trade)
        if pos_qty != 0 and not ok and i > entry_bar:
            _close_position(close_px, i, bar_label)
            continue

        # Open new trade
        if pos_qty == 0 and ok:
            risk_amt = equity * (risk_per_trade_pct / 100.0)
            if risk_amt <= 0 or close_px <= 0:
                continue
            qty = risk_amt / close_px
            pos_qty = -qty if is_short_bias else qty
            entry_px = close_px
            entry_bar = i
            # Same-bar exit if we opened on the final bar (otherwise position would never close)
            if i == n - 1:
                _close_position(close_px, i, bar_label)
            continue

        # Last bar: close open position at close
        if i == n - 1 and pos_qty != 0:
            _close_position(close_px, i, bar_label)

    ret_pct = ((equity - initial_equity) / initial_equity) * 100 if initial_equity else 0.0
    win_rate = (wins / completed_trades * 100) if completed_trades else 0.0

    gross_profit = sum(t["pnl"] for t in trade_log if t["pnl"] > 0)
    gross_loss = abs(sum(t["pnl"] for t in trade_log if t["pnl"] < 0))
    profit_factor: float | None
    if gross_loss > 0:
        profit_factor = round(gross_profit / gross_loss, 3)
    elif gross_profit > 0:
        profit_factor = None  # no losing trades
    else:
        profit_factor = None

    return {
        "supported": True,
        "symbol_mode": "SHORT" if is_short_bias else "LONG",
        "trades": completed_trades,
        "win_rate_pct": round(win_rate, 2),
        "profit_pct": round(ret_pct, 2),
        "max_drawdown_pct": round(max_dd * 100, 2),
        "final_equity": round(equity, 2),
        "buy_and_hold_pct": round(buy_hold_pct, 2),
        "profit_factor": profit_factor,
        "trade_log": trade_log,
        "disclaimer": (
            "Bar-close simulation on equity; not options PnL. "
            "Daily VWAP in backtest is cumulative over the window — intraday session VWAP differs. "
            "Slippage/brokerage are simplified models."
        ),
    }
