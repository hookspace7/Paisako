# Plan: Simpler strategies + trustworthy backtests

**Status:** Planning (not executed). **Goal:** Make strategies easier to define and interpret, and align backtest results with what live evaluation actually measures.

---

## Current baseline (code reality)

| Area | Today | Limitation |
|------|--------|------------|
| Rules | JSON conditions in [`strategy_engine.py`](backend/app/services/strategy_engine.py) | Powerful but easy to overfit with many ANDs |
| Live eval | Indicators + optional PCR from option chain | PCR not available on every tick historically |
| Backtest | [`backtest_engine.py`](backend/app/services/backtest_engine.py) | Long-only equity proxy; enters/exits on **close**; **no slippage/fees**; **PCR = omitted** in `build_context_from_candles(..., option_summary=None)` so **PCR strategies are not honestly backtested** |
| VWAP | Computed from OHLCV in [`indicator_service`](backend/app/services/indicator_service.py) | On **daily** bars, VWAP behaves like cumulative volume-weighted price over the whole series — **not the same as intraday session VWAP** used mentally for “price vs VWAP” |

---

## 1. Simpler strategies (product + rules)

### 1.1 Fewer, clearer templates

- Cap **default templates** at **3–4 conditions** with explicit **AND** (optionally one **OR** group later).
- Add **strategy “complexity score”** in UI: warn when more than N conditions or nested logic.
- **Preset parameters** only (e.g. RSI period 14, EMA 9/21) — hide raw JSON behind “Advanced”.

### 1.2 Reduce false positives (engine)

- **Confirmation**: optional rule flag `require_bars: 2` — signal must pass on **two consecutive bar closes** before counting as a trade (reduces one-bar noise).
- **Cooldown**: optional `min_bars_between_signals` to avoid stacking entries in chop.
- **Regime filter (simple)**: optional condition template “trade only if ADX > X or ATR% in range” (adds one indicator; roadmap-aligned without full ML regime yet).

### 1.3 Honest labelling

- Tag strategies that **require option-chain data** (PCR): **“Live / forward only — historical backtest not supported unless OI history is supplied.”**

---

## 2. More accurate backtests (methodology)

### 2.1 Align bar semantics with the rule set

- **If strategy uses session concepts (VWAP, intraday breakout):** backtest must use the **same interval** as live (e.g. 5m/15m), not silently use daily. Add API/UI: **“Backtest interval”** must match strategy design.
- **VWAP:** either  
  - **(A)** reset VWAP per session in backtest when using intraday bars + session calendar, or  
  - **(B)** rename indicator in daily backtests to “cumulative VWAP proxy” and exclude from “simple” templates on daily.

### 2.2 Fix PCR / OI-dependent rules in backtest

- **Short term:** for strategies with `pcr` in conditions, **skip backtest** or return explicit `backtest_not_supported_reason: "requires_historical_option_chain"`.
- **Long term:** optional **historical OI snapshots** (storage + ingestion) — only then enable PCR in walk-forward.

### 2.3 Execution realism (incremental)

- **Slippage model:** configurable `slippage_bps` or tick-based on entry/exit.
- **Costs:** add brokerage + taxes (even rough %) to net PnL.
- **Entry timing:** configurable **next bar open** vs **same bar close** (close is optimistic).

### 2.4 Direction consistency

- Today backtest is **long-biased** for CALL; **PUT** strategies need a defined model (short underlying proxy, or option payoff stub). Until then, label PUT backtests as **approximate** or **disabled**.

### 2.5 Walk-forward / quality (roadmap Phase 1 alignment)

- **Walk-forward:** train/split windows (e.g. optimize on W1, test on W2) — higher effort; sequence after single-window backtest is honest.
- **Monte Carlo:** shuffle returns or bootstrap — after base metrics stable.

---

## 3. Outputs traders can trust

Extend backtest response with:

- **Trade log:** list of `{entry_time, exit_time, entry_px, exit_px, pnl, reason}`.
- **Metrics:** profit factor, avg win/loss, max consecutive losses, **buy-and-hold comparison** on same window.
- **Disclaimers** in API + UI: assumptions (fees, slippage, no PCR unless data).

---

## 4. Suggested implementation order (vertical slices)

```mermaid
flowchart TD
  A[Honest_PCR_and_PUT_labelling] --> B[Intraday_backtest_interval]
  B --> C[Slippage_fees_entry_model]
  C --> D[Trade_log_and_metrics]
  D --> E[Confirmation_cooldown_rules]
  E --> F[Walk_forward_v2]
```

1. **Honesty pass:** PCR strategies + PUT backtest behaviour documented and enforced in API.  
2. **Interval + VWAP:** intraday historical fetch + session VWAP rules for intraday strategies.  
3. **Costs + slippage + entry mode.**  
4. **Richer metrics + trade list.**  
5. **Confirmation / cooldown** in engine + backtest parity.  
6. **Walk-forward** (later).

---

## 5. Open decisions (need your input later)

- Primary instrument for retail MVP: **cash equity**, **index**, or **options** (affects PUT model and PCR priority).
- Whether to **block** misleading backtests in UI or show with **strong warnings**.

---

## Implemented (MVP)

- **POST `/api/strategy/backtest`**: `from_date` + `to_date` (YYYY-MM-DD) **or** `days` lookback; `interval`; optional `slippage_bps`, `brokerage_pct_round_trip`; returns `bars`, `trade_log`, `buy_and_hold_pct`, `profit_factor`, disclaimers.
- **PCR strategies**: rejected before Kite fetch with `supported: false` and explanation.
- **PUT strategies**: short equity proxy in [`backtest_engine.py`](../backend/app/services/backtest_engine.py).
- **UI**: [`StrategyBacktestPanel.tsx`](../frontend/src/components/StrategyBacktestPanel.tsx) on the Strategies page.

## 6. Traceability to roadmap PDF

- Aligns with **Phase 1**: automated backtesting, walk-forward, Monte Carlo, backtest quality — we sequence **honest single-window backtest + trade log** first, then walk-forward/Monte Carlo.
- **AI backtest quality scorer** can later flag lookahead risk, unsupported PCR, etc.
