# Five-check chart analysis

The active Markets and Chart screens use one candle snapshot for the chart,
SMC overlays and trade validation. Delta analysis is public market data;
no account credentials or order placement are involved.

## Calculation policy

Only completed candles enter the checks. A minimum of 100 completed bars is
required. Rows are validated as OHLCV units, sorted, and deduplicated. Missing
recent bars in continuous markets, invalid rows or stale data block entries.
Delta dates are UTC with offsets; Indian session dates retain their timezone.
The forming candle remains visible on the chart but cannot confirm a setup.

There are five checks, not five separate trading signals:

1. EMA 21/50: price must be on the trend side of EMA 21, the EMA gap must exceed
   0.15 ATR, and the three-bar EMA 21 slope must exceed 0.05 ATR in that direction.
2. Wilder RSI 14: 52-70 confirms bullish momentum; 30-48 confirms bearish
   momentum. Extreme momentum blocks chasing rather than initiating a reversal.
3. Wilder ATR 14: current ATR must be 0.5-2 times the median of the preceding
   50 ATR readings, and price must be within 2 ATR of EMA 21. ATR is a volatility
   check, not a directional vote.
4. Relative volume: last completed volume / mean of the preceding 20 bars,
   excluding the current bar. At least 1.1x and a candle in the trend direction
   are required. Zero or unavailable volume cannot confirm a setup.
5. SMC: a confirmed BOS or CHoCH in the trend direction within eight completed
   bars, with price still holding beyond the broken level.

All five must pass. A separate risk gate also requires a confirmed swing for
invalidation. The stop is beyond that swing by 0.25 ATR, at least 1.5 ATR from
the reference close, and no more than 3 ATR away. An opposing swing or active
zone within 2R blocks the setup. A 2R objective is hypothetical, before costs,
and must be recalculated at an intended entry. No stop is submitted to a broker.

These thresholds are explicit default policies, not parameters optimized on
this account or evidence of an expected win rate. Historical outcome testing
with fees/slippage and out-of-sample validation remains future work. No higher
timeframe, news, funding, execution depth or liquidation model is implied.

## SMC semantics

- A swing requires two completed bars to its right. BOS/CHoCH only sees swings
  confirmed before the event; one close break is emitted per referenced swing.
- FVGs require a three-bar gap with a directional middle-candle body at least
  60% of its range. Zones remain consumed after a full traversal.
- Order blocks use the last opposing candle before a displacement exceeding
  1.2 times the previous ATR and breaking the preceding three-bar range. Their
  lifecycle starts at the impulse, not at the earlier opposing candle.
- Swept or broken liquidity is consumed. High sweeps are buy-side liquidity;
  low sweeps are sell-side liquidity.
- Candle pressure is signed body/range times volume. It is an OHLCV proxy,
  not actual traded delta, and does not add a sixth chart vote.
- Legacy `confidence` is compatibility data, not a calibrated probability.
  The new response declares its meaning; the UI shows checks aligned out of five.

## API and refresh

`GET /api/market/crypto/analysis/{symbol}?interval=60minute&days=180` returns
`chart_candles`, structure and zones, `data_quality`, and `validation`.
Authenticated broker analysis uses `/api/market/smc/{symbol}` with the same
validation contract. Both paths use the selected interval.

Delta history responses have a 2000-candle limit. The request is bounded to the
latest 1998 intervals, so an oversized lookback cannot silently select an old
window. Unsupported Delta intervals are rejected. This is recent-window
analysis, not a complete history export.

The UI polls the snapshot every 30 seconds, preserves the visible chart range,
clears old symbol/timeframe analysis immediately, and pauses validation on a
fetch error. It renders actual broker candles rather than synthesizing bars
from sampled quotes. Shared chart tick handling never overwrites a closed bar.

## Verification and references

Run `python -m pytest tests/test_trade_validation.py tests/test_smc_service.py
tests/test_smc_strategy.py -q` from the backend environment. Regression coverage
includes future-data invariance, bearish pressure, zone consumption, forming
candles, quality gates, both setup directions, risk geometry and alert deduping.

- [Delta candle API and response limits](https://docs.delta.exchange/#get-historical-ohlc-candles)
- [RSI definition](https://www.tradingview.com/support/solutions/43000502338-relative-strength-index-rsi/)
- [ATR definition](https://www.tradingview.com/support/solutions/43000501823-average-true-range-atr/)
