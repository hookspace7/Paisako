import { apiClient } from "./client";

export interface AnalyzeRequest {
  symbol: string;
  message?: string;
}

export interface AnalyzeResponse {
  analysis: string;
  symbol: string;
}

export interface InsightsResponse {
  factors: string;
  trends: string;
  news_context: string;
}

export const analyze = async (body: AnalyzeRequest) => {
  const res = await apiClient.post<AnalyzeResponse>("/api/ai/analyze", body);
  return res.data;
};

export interface InsightsData {
  factors: string;
  trends: string;
  news_context: string;
}

export interface IndicatorUsed {
  name: string;
  current_value: string;
  signal: "bullish" | "bearish" | "neutral";
  explanation: string;
}

export interface BacktestResult {
  entry_level: number;
  sl_level: number;
  t1_level: number;
  target_level: number;
  outcome: "target_hit" | "sl_hit" | "t1_partial_sl" | "open";
  t1_hit: boolean;
  t1_hit_time: string | null;
  exit_level: number | null;
  exit_time: string | null;
  points_gained: number | null;
  partial_points: number | null;
}

export interface TradeIdea {
  direction: string;
  rationale: string;
  strike_selection: string;
  delta_guidance?: string;
  breakout_time?: string;
  breakout_level?: number;
  breakout_type?: "breakout" | "breakdown";
  entry_condition?: string;
  entry_price_range: { min: number; max: number };
  stop_loss_index_level: number;
  target_1_level?: number;
  target_1_action?: string;
  target_index_level: number;
  target_2_action?: string;
  risk_reward?: string;
  confidence: number;
  time_horizon: string;
  preferred_entry_window?: string;
  avoid_entry_if?: string;
  indicators_used: IndicatorUsed[];
  backtest?: BacktestResult;
}

export interface CandleData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface TradeIdeasResponse {
  symbol: string;
  ltp?: number;
  market_bias: "bullish" | "bearish" | "neutral";
  summary: string;
  ideas: TradeIdea[];
  candles?: CandleData[];
  date?: string;
  is_historical?: boolean;
  has_learning_data?: boolean;
  error?: string;
}

export const getTradeIdeas = async (symbol: string, underlying?: string, date?: string) => {
  const res = await apiClient.post<TradeIdeasResponse>("/api/ai/trade-ideas", {
    symbol,
    underlying,
    date: date || undefined,
  });
  return res.data;
};

export interface SimulateTradeRequest {
  symbol: string;
  underlying: string;
  date: string;
  direction: string;
  moneyness: "ATM" | "ITM";
  entry_time: string;
  exit_time: string;
  profit_target: number;
  stop_loss: number;
  entry_level: number;
}

export interface OptionSymbolInfo {
  tradingsymbol: string;
  exchange: string;
  strike: number;
  expiry: string;
  lot_size: number;
}

export interface SimulateTradeResponse {
  outcome: "target_hit" | "sl_hit" | "time_exit";
  direction: string;
  moneyness: string;
  entry_level: number;
  entry_time: string;
  exit_level: number | null;
  exit_time: string | null;
  target_level: number;
  sl_level: number;
  index_pnl: number;
  delta_used: number;
  estimated_premium_pnl: number;
  estimated_rupee_pnl: number;
  option_symbol: OptionSymbolInfo | null;
  lot_size: number;
  profit_target_pts: number;
  candles: CandleData[];
}

export const simulateTrade = async (body: SimulateTradeRequest) => {
  const res = await apiClient.post<SimulateTradeResponse>("/api/ai/simulate-trade", body);
  return res.data;
};

/* ---------- Breakout Scanner ---------- */

export interface BreakoutSignal {
  time: string;
  candle_index: number;
  level: number;
  level_name: string;
  signal_type: "breakout" | "breakdown" | "crossover" | "vwap_reclaim" | "volume_spike";
  direction: "bullish" | "bearish";
  strength: "strong" | "moderate" | "weak";
  close: number;
  description: string;
  indicators: {
    ema9: number | null;
    ema21: number | null;
    rsi: number | null;
    vwap: number | null;
    volume: number;
    volume_avg: number | null;
  };
}

export interface KeyLevel {
  name: string;
  price: number;
  type: "support" | "resistance" | "neutral";
}

export interface BreakoutScanResponse {
  symbol: string;
  ltp: number;
  scan_time: string;
  date: string;
  is_historical: boolean;
  signals: BreakoutSignal[];
  levels: KeyLevel[];
  candles: CandleData[];
  candle_count: number;
}

export const scanBreakouts = async (symbol: string, underlying?: string, date?: string) => {
  const res = await apiClient.post<BreakoutScanResponse>("/api/ai/breakout-scan", {
    symbol,
    underlying,
    date: date || undefined,
  });
  return res.data;
};

export const getInsights = async (symbol: string) => {
  const res = await apiClient.get<{ symbol: string; insights: InsightsData }>(
    `/api/ai/insights/${encodeURIComponent(symbol)}`
  );
  return res.data;
};

/* ---------- Adaptive Trading Engine ---------- */

export interface MarketStateInfo {
  state: "TRENDING" | "SIDEWAYS" | "VOLATILE";
  direction: "bullish" | "bearish" | null;
  confidence: number;
  reasons: string[];
  indicators: {
    ema_gap_pct: number | null;
    bb_width_pct: number | null;
    atr: number | null;
    rsi: number | null;
    crossover_count: number;
  };
}

export interface ScoringBreakdown {
  market_state: number;
  candle: number;
  indicator: number;
  level: number;
}

export interface OptionInfo {
  tradingsymbol: string;
  exchange: string;
  strike: number;
  expiry: string;
  lot_size: number;
  option_type: string;
  ltp?: number;
}

export interface AdaptiveSignal {
  type: "CALL" | "PUT";
  entry: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  target_rr: string;
  score: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  scoring_breakdown: ScoringBreakdown;
  strategy_used: string;
  strategy_name: string;
  reason: string;
  candle_pattern: string | null;
  position_advice: string;
  time: string;
  valid_until?: string | null;
  status?: "active" | "expired";
  option?: OptionInfo | null;
  is_recommended?: boolean;
}

export interface StrategyOption {
  id: string;
  name: string;
  description: string;
}

export interface KillSwitchInfo {
  active: boolean;
  reason: string | null;
  consecutive_losses: number;
  daily_pnl: number;
}

export interface RiskSnap {
  profile: string;
  trades_today: number;
  max_trades_per_day: number;
  realized_pnl_today: number;
  max_loss_inr_per_day: number;
  kill_switch: boolean;
  kill_reason: string;
  consecutive_losses: number;
  win_rate: number;
  total_trades_completed: number;
}

export interface AdaptiveScanResponse {
  symbol: string;
  date: string;
  is_historical: boolean;
  scan_time: string;
  market_state: MarketStateInfo;
  selected_strategies: StrategyOption[];
  signals: AdaptiveSignal[];
  kill_switch: KillSwitchInfo;
  risk: RiskSnap;
  candles: CandleData[];
  candle_count: number;
}

export const adaptiveScan = async (symbol: string, date?: string) => {
  const res = await apiClient.post<AdaptiveScanResponse>("/api/ai/adaptive-scan", {
    symbol,
    date: date || undefined,
  }, { timeout: 60_000 });
  return res.data;
};

export interface AdaptiveSimRequest {
  symbol: string;
  date: string;
  signal_time: string;
  direction: string;
  entry: number;
  stop_loss: number;
  target_1: number;
  target_2: number;
  duration_minutes?: number;
}

export interface AdaptiveSimResponse {
  outcome: "target_hit" | "sl_hit" | "t1_partial_sl" | "time_exit";
  direction: string;
  entry: number;
  exit_level: number | null;
  exit_time: string | null;
  stop_loss: number;
  target_1: number;
  target_2: number;
  t1_hit: boolean;
  t1_hit_time: string | null;
  index_pnl: number;
  delta_used: number;
  premium_pnl: number;
  rupee_pnl: number;
  lot_size: number;
  option: OptionInfo | null;
  duration_minutes: number;
  signal_time: string;
  candles: CandleData[];
}

export const simulateAdaptiveSignal = async (body: AdaptiveSimRequest) => {
  const res = await apiClient.post<AdaptiveSimResponse>("/api/ai/adaptive-simulate", body);
  return res.data;
};

/* ---------- Batch Simulate All Signals ---------- */

export interface BatchTradeResult {
  direction: string;
  strategy: string;
  score: number;
  signal_time: string;
  entry: number;
  exit_level: number | null;
  exit_time: string | null;
  stop_loss: number;
  target_1: number;
  target_2: number;
  outcome: string;
  t1_hit: boolean;
  points: number;
  is_win: boolean;
}

export interface BatchSimSummary {
  total_points: number;
  win_count: number;
  loss_count: number;
  win_points: number;
  loss_points: number;
  win_rate: number;
  avg_win_pts: number;
  avg_loss_pts: number;
  target_hit_count: number;
  sl_hit_count: number;
  t1_partial_count: number;
  time_exit_count: number;
  lot_size: number;
  est_rupee_pnl: number;
}

export interface BatchSimResponse {
  symbol: string;
  date: string;
  duration_minutes: number;
  total_signals: number;
  simulated: number;
  trades: BatchTradeResult[];
  summary: BatchSimSummary;
}

export const batchSimulateSignals = async (
  symbol: string,
  date: string,
  signals: Array<{
    direction: string;
    entry: number;
    stop_loss: number;
    target_1: number;
    target_2: number;
    signal_time: string;
    strategy: string;
    score: number;
  }>,
  durationMinutes: number = 60,
) => {
  const res = await apiClient.post<BatchSimResponse>("/api/ai/adaptive-batch-simulate", {
    symbol,
    date,
    signals,
    duration_minutes: durationMinutes,
  });
  return res.data;
};
