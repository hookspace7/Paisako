import { apiClient } from "./client";

export type StrategySignal = {
  symbol: string;
  signal: string;
  entry: number;
  stop_loss: number;
  target: number;
  confidence: number;
  strategy: string;
  strategy_id?: string;
  mode: string;
  timestamp: string;
  indicators_snapshot?: Record<string, number | null | undefined>;
};

export type StrategyRuntime = {
  execution_mode: string;
  enabled_strategy_ids: string[];
  use_builtin: boolean;
  auto_trade_quantity: number;
  auto_product: string;
  trade_symbol?: string | null;
};

export async function getStrategyConfig() {
  const { data } = await apiClient.get<{ runtime: StrategyRuntime; risk: Record<string, unknown> }>(
    "/api/strategy/config"
  );
  return data;
}

export async function patchStrategyConfig(patch: Partial<StrategyRuntime & { risk_profile: string }>) {
  const { data } = await apiClient.patch("/api/strategy/config", patch);
  return data as { runtime: StrategyRuntime; risk: Record<string, unknown> };
}

export async function listStrategies() {
  const { data } = await apiClient.get<{
    builtin: Record<string, unknown>[];
    user: Record<string, unknown>[];
    runtime: StrategyRuntime;
  }>("/api/strategy/strategies");
  return data;
}

export async function saveStrategy(strategy: Record<string, unknown>) {
  const { data } = await apiClient.post("/api/strategy/strategies", { strategy });
  return data as { strategy: Record<string, unknown> };
}

export async function deleteStrategy(strategyId: string) {
  await apiClient.delete(`/api/strategy/strategies/${encodeURIComponent(strategyId)}`);
}

export async function evaluateStrategies(symbol: string, interval = "day") {
  const { data } = await apiClient.post<{ symbol: string; live_price: number; signals: StrategySignal[] }>(
    "/api/strategy/evaluate",
    { symbol, interval }
  );
  return data;
}

export type BacktestTradeRow = {
  side: string;
  entry_time: string;
  exit_time: string;
  entry_price: number;
  exit_price: number;
  pnl: number;
  equity_after: number;
};

export type BacktestResult = {
  symbol: string;
  interval: string;
  from_date: string;
  to_date: string;
  bars: number;
  supported: boolean;
  error?: string;
  symbol_mode?: string;
  trades?: number;
  win_rate_pct?: number;
  profit_pct?: number;
  max_drawdown_pct?: number;
  final_equity?: number;
  buy_and_hold_pct?: number;
  profit_factor?: number | null;
  trade_log?: BacktestTradeRow[];
  disclaimer?: string;
};

export async function runBacktest(payload: {
  symbol: string;
  strategy: Record<string, unknown>;
  interval?: string;
  from_date?: string;
  to_date?: string;
  days?: number;
  initial_equity?: number;
  risk_per_trade_pct?: number;
  slippage_bps?: number;
  brokerage_pct_round_trip?: number;
}) {
  const { data } = await apiClient.post<BacktestResult>("/api/strategy/backtest", payload);
  return data;
}

export async function validateSignalWithAI(signal: StrategySignal, notes?: string) {
  const { data } = await apiClient.post("/api/ai/validate-signal", { signal, notes: notes ?? "" });
  return data as {
    confidence?: number;
    adjusted_confidence?: number;
    approved?: boolean | null;
    reasoning?: string;
    error?: string;
  };
}
