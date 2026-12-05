# Strategy intelligence layer

## Overview

- **`app/services/strategy_engine.py`** — JSON rule evaluation (AND/OR, comparisons, crossover blocks), multi-strategy run, execution mode in runtime config.
- **`app/services/indicator_service.py`** — EMA 9/21, VWAP, RSI, volume SMA, Bollinger (bar-close based; no lookahead in `build_context_from_candles`).
- **`app/services/option_chain_service.py`** — Call/Put OI aggregation and PCR for nearest expiry/strikes.
- **`app/services/risk_engine.py`** — Profile limits, trades/day, kill switch; used by **`order_flow.place_order_with_risk`**.
- **`app/services/strategy_ws.py`** — Throttled (~15s) evaluation on WebSocket ticks; work in `run_in_executor`; optional FULL_AUTO via **`strategy_execution.maybe_auto_execute`**.
- **`app/services/backtest_engine.py`** — Bar walk-forward proxy metrics (win rate, return %, max drawdown).

## HTTP API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/strategy/config` | Runtime + risk snapshot |
| PATCH | `/api/strategy/config` | `execution_mode`, `enabled_strategy_ids`, `use_builtin`, `auto_trade_quantity`, `auto_product`, `trade_symbol`, `risk_profile` |
| GET | `/api/strategy/strategies` | Builtin examples + user strategies |
| POST | `/api/strategy/strategies` | Save/update user strategy JSON |
| DELETE | `/api/strategy/strategies/{id}` | Remove user strategy |
| POST | `/api/strategy/evaluate` | Body: `{ "symbol": "NSE:NIFTY 50", "interval": "day" }` |
| POST | `/api/strategy/backtest` | Body: `symbol`, `strategy`, `days`, `interval` |
| POST | `/api/strategy/ai-validate` | Body: `{ "signal": {...}, "notes": "" }` |
| GET | `/api/market/option-chain/{symbol}` | Underlying key e.g. `NIFTY` — OI + PCR summary |
| POST | `/api/ai/validate-signal` | Same AI validation as above |

## WebSocket

Connected clients subscribed to symbols receive:

- `type: "strategy_signal"` — payload matches engine output (entry, SL, target, confidence, indicators snapshot).
- `type: "strategy_auto_executed"` — when `execution_mode` is `FULL_AUTO` and `place_order_with_risk` succeeds.

Evaluation is **throttled per user+symbol** to avoid blocking the poll loop and over-calling Kite.

## Execution modes

1. **`SIGNAL_ONLY`** — signals only (WS + REST).
2. **`SEMI_AUTO`** — signals only; user places orders from Trade UI (confirm manually).
3. **`FULL_AUTO`** — market orders after risk check. For **indices**, set **`trade_symbol`** in runtime config to a tradable instrument (future/option/stock); the engine still computes on the streamed key.

## Orders

`POST /api/orders` routes through **`place_order_with_risk`** (same as strategy auto-exec): max trades/day, kill switch, price estimate for notional checks.

## Frontend

Route **`/strategies`**: mode selector, risk profile, enable builtin rules, stream symbol, optional trade symbol for auto-exec, live signal list + confidence meter + **AI validate**.

### Beginner-friendly copy (built-in strategies)

Each entry in `EXAMPLE_STRATEGIES` can include optional narrative fields returned by the API (and shown in the UI):

- `summary`, `for_beginners`, `chart_explanation`
- `indicators_explained` (list of strings)
- `when_to_expect_signals`, `risks`

User-defined strategies in JSON may include the same keys; otherwise the UI shows a short “custom strategy” notice.

The **Indicator guide** (collapsible) and **Show on chart** presets mirror these explanations on the embedded chart (EMA 9/21, VWAP, Bollinger, volume).

## Environment

Uses existing `OPENAI_API_KEY` for `/api/ai/validate-signal` and strategy AI validate endpoint.
