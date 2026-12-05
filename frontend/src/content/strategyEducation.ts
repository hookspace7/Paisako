import type { IndicatorConfig } from "../components/LightweightChart";

/** Plain-English glossary — show before users enable strategies or indicators. */
export const INDICATOR_GLOSSARY: { term: string; short: string; detail: string }[] = [
  {
    term: "EMA (9 & 21)",
    short: "Smoothed price lines that react faster (9) or slower (21) to recent prices.",
    detail:
      "When the faster line crosses above the slower one, many traders read that as building upward pressure. Crossovers can happen often in sideways markets — always combine with context (trend, volume, events).",
  },
  {
    term: "VWAP",
    short: "Volume-weighted average price — ‘fair’ average price accounting for how much traded at each level.",
    detail:
      "Often used intraday: price sustained above VWAP can mean buyers more aggressive; below can mean sellers. On daily charts it is an approximation of session-style behaviour over past bars.",
  },
  {
    term: "RSI",
    short: "Momentum oscillator from 0–100; compares recent up-moves vs down-moves.",
    detail:
      "Above ~70 is often called overbought (not ‘sell now’); below ~30 oversold (not ‘buy now’). The app uses thresholds like 50 or 35 in rules — those are engineering choices, not universal truths.",
  },
  {
    term: "Bollinger Bands",
    short: "A middle average with an upper and lower band based on volatility.",
    detail:
      "Price at the upper band can mean strength or overextension; at the lower band, weakness or capitulation. Breakouts outside the bands can continue or snap back — risk management still applies.",
  },
  {
    term: "Volume vs average",
    short: "Compares today’s bar volume to a simple average of past volumes.",
    detail:
      "Unusually high volume can validate a move; very low volume can mean fragile breakouts. Our engine uses it in the breakout-style template.",
  },
  {
    term: "PCR (put–call ratio)",
    short: "Put open interest divided by call open interest (from the option chain).",
    detail:
      "High PCR can mean hedging or bearish positioning — interpretation depends on expiry, events, and regime. Never use PCR alone; the caution strategy here also checks RSI.",
  },
];

export const EXECUTION_MODE_HELP: { value: string; title: string; body: string }[] = [
  {
    value: "SIGNAL_ONLY",
    title: "Signal only (safest to learn)",
    body: "The app shows ideas only. No orders are placed. Use this while you learn what each indicator and strategy means.",
  },
  {
    value: "SEMI_AUTO",
    title: "Semi-auto",
    body: "Signals appear in the panel; you decide and place trades yourself (e.g. from the Trade page). Good when you want discipline but full human confirmation.",
  },
  {
    value: "FULL_AUTO",
    title: "Full auto",
    body: "Eligible signals can trigger real orders through your broker after risk checks (daily trade cap, kill switch). Requires a valid tradable symbol. Only use when you understand the risks.",
  },
];

export const RISK_PROFILE_HELP: { value: string; title: string; body: string }[] = [
  {
    value: "CONSERVATIVE",
    title: "Conservative",
    body: "Fewer trades per day, tighter default stop/target percentages vs aggressive, and a lower daily loss limit before the kill switch. Suited to learning and capital preservation.",
  },
  {
    value: "MODERATE",
    title: "Moderate",
    body: "Balanced defaults — between conservative and aggressive. Still not advice; tune to your own risk tolerance.",
  },
  {
    value: "AGGRESSIVE",
    title: "Aggressive",
    body: "Allows more trades and wider default levels. Higher risk of drawdown; only for users who accept that.",
  },
];

/** Chart indicator presets to visualize how each builtin strategy “thinks”. */
export const STRATEGY_CHART_PRESETS: Record<string, IndicatorConfig[]> = {
  builtin_trend_ema_vwap: [
    { id: "edu-ema9", type: "ema", period: 9, color: "#ca8a04" },
    { id: "edu-ema21", type: "ema", period: 21, color: "#9333ea" },
    { id: "edu-vwap", type: "vwap", color: "#0891b2" },
  ],
  builtin_breakout_bb: [
    { id: "edu-bb", type: "bollinger", period: 20, stdDev: 2, color: "#64748b" },
    { id: "edu-vol", type: "volume", period: 0 },
  ],
  builtin_reversal_rsi: [
    { id: "edu-bb-rev", type: "bollinger", period: 20, stdDev: 2, color: "#64748b" },
    { id: "edu-ema21-rev", type: "ema", period: 21, color: "#9333ea" },
  ],
  builtin_pcr_bearish: [
    { id: "edu-ema9-bear", type: "ema", period: 9, color: "#ca8a04" },
    { id: "edu-ema21-bear", type: "ema", period: 21, color: "#9333ea" },
  ],
};
