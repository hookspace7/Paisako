import { apiClient } from "./client";

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH";
export type PerformanceSource = "DELTA_LIVE" | "UNAVAILABLE" | "DEMO" | "PAPER" | "BACKTEST";

export interface TraderPerformance {
  source: PerformanceSource;
  currency: string | null;
  dataQuality: {
    source: string;
    lastSyncedAt: string | null;
    freshness: "FRESH" | "STALE" | "UNAVAILABLE";
    freshnessThresholdSeconds: number;
    historyStart: string | null;
    historyEnd: string | null;
    coverage: "BOUNDED_WINDOW" | "UNAVAILABLE";
    historyComplete: boolean;
    coverageNote: string;
  };
  daily: Array<{ date: string; equity: number | null; netPnl: number | null }>;
  return7d: number | null;
  return30d: number | null;
  return90d: number | null;
  return6m: number | null;
  return1y: number | null;
  returnAllTime: number | null;
  totalTrades: number | null;
  winningTrades: number | null;
  losingTrades: number | null;
  winRate: number | null;
  averageWinner: number | null;
  averageLoser: number | null;
  profitFactor: number | null;
  maxDrawdown: number | null;
  currentDrawdown: number | null;
  averageDuration: string | null;
  averageRisk: number | null;
  bestTrade: number | null;
  worstTrade: number | null;
  totalRealizedPnl: number | null;
  riskAdjustedReturn: number | null;
  consistencyScore: number | null;
  trackRecordLength: string;
}

export interface TraderProfile {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  bio: string;
  tradingExperience: string;
  tradingStyle: string;
  markets: string[];
  riskLevel: RiskLevel;
  brokerVerified: boolean;
  trackRecordStart: string | null;
  hostStatus: string;
  verificationStatus: string;
  followers: number;
  score: number | null;
  performance: TraderPerformance;
}

export interface BrokerCatalogItem {
  code: string;
  displayName: string;
  status: string;
  firstIntegration: boolean;
  capabilities: string[];
}

export async function getDiscoverTraders(params?: {
  risk?: string;
  market?: string;
  sort?: string;
}) {
  const { data } = await apiClient.get<{ traders: TraderProfile[]; sort: string }>("/api/social/discover", { params });
  return data;
}

export async function getTrader(username: string) {
  const { data } = await apiClient.get<{ trader: TraderProfile }>(`/api/social/traders/${username}`);
  return data.trader;
}

export async function followTrader(username: string) {
  const { data } = await apiClient.post<{ status: string; trader: TraderProfile }>(
    `/api/social/traders/${username}/follow`,
  );
  return data;
}

export async function unfollowTrader(username: string) {
  const { data } = await apiClient.delete<{ status: string; trader: TraderProfile }>(
    `/api/social/traders/${username}/follow`,
  );
  return data;
}

export async function getFollowing() {
  const { data } = await apiClient.get<{ traders: TraderProfile[] }>("/api/social/me/following");
  return data.traders;
}

export async function getBrokerCatalog() {
  const { data } = await apiClient.get<{ brokers: BrokerCatalogItem[] }>("/api/social/brokers");
  return data.brokers;
}

export interface HostTradeEvent {
  id: string;
  host_user_id: string;
  broker: string;
  broker_order_id: string;
  trade_symbol: string;
  transaction_type: "BUY" | "SELL";
  quantity: number;
  average_price: number;
  product: string;
  order_type: string;
  filled_quantity: number;
  detected_at: string;
}

export interface CopyExecutionEvent {
  id: string;
  host_trade_event_id: string;
  follower_user_id: string;
  follower_name?: string;
  host_user_id: string;
  copy_symbol: string;
  transaction_type: "BUY" | "SELL";
  requested_quantity: number;
  order_type: string;
  limit_price?: number | null;
  status: "PENDING_BROKER" | "PENDING" | "PAPER_EXECUTED" | "EXECUTED" | "FAILED" | "SKIPPED";
  status_reason?: string | null;
  follower_order_id?: string | null;
  created_at: string;
}

export interface CopyOverview {
  host: { userId: string; displayName: string; broker: string; mode: string; username?: string };
  subscribers: { active: number; executable: number; pendingBroker: number };
  hostTrades: HostTradeEvent[];
  copyEvents: CopyExecutionEvent[];
  hostMetrics: {
    totalTrades: number;
    totalQuantity: number;
    grossNotional: number;
    totalFees: number;
    realizedPnl: number;
    winningTrades: number;
    losingTrades: number;
    winRate: number;
    symbolsTraded: string[];
    latestPositions: unknown;
    latestMargins: unknown;
    latestOrdersCount: number;
    paperExecutions: number;
    dailyPnl?: { date: string; pnl: number }[];
    tradeDistribution?: { symbol: string; count: number }[];
  };
  lastBrokerSnapshotAt?: string | null;
  followers?: { display_name: string; email?: string; created_at?: string; follower_user_id: string }[];
  openPositions?: { symbol: string; quantity: number; side: string; entryPrice?: number | null; ltp: number; unrealizedPnl: number; realizedPnl: number }[];
  profit?: { openPnl: number; realizedPnl: number; totalPnl: number };
}

export async function getCopyOverview() {
  const { data } = await apiClient.get<CopyOverview>("/api/social/copy/overview");
  return data;
}

export async function getHostDesk() {
  const { data } = await apiClient.get<CopyOverview>("/api/social/host/desk");
  return data;
}

export async function retriggerHostCopy(body: { request_id: string; trade_id?: string; symbol?: string; side?: string }) {
  return (await apiClient.post<{ notified: number; excluded: number; referencePrice: number; expiresAt: string }>("/api/social/host/retrigger-copy", body)).data;
}

export async function startPaperCopy(body: { host: string; capital: number; risk: number; leverage: number }) {
  const { data } = await apiClient.post("/api/social/paper-copy", body);
  return data;
}

export async function syncHostTrades() {
  const { data } = await apiClient.post<{
    status: string;
    detected: number;
    newHostTrades: number;
    copyOrdersPrepared: number;
    stateChanged: boolean;
    snapshotChanged: boolean;
    overview: CopyOverview;
  }>("/api/social/copy/sync-host-trades", {});
  return data;
}

export interface HostPerformanceOverview {
  periodDays: number;
  summary: {
    currency: string;
    equity: number;
    availableBalance: number;
    realizedPnl: number;
    unrealizedPnl: number;
    totalPnl: number;
    fees: number;
    funding: number;
    totalTrades: number;
    closedTrades: number;
    winningTrades: number;
    losingTrades: number;
    winRate: number | null;
    profitFactor: number | null;
    averageWin: number | null;
    averageLoss: number | null;
    bestTrade: number | null;
    worstTrade: number | null;
    maxDrawdownPct: number | null;
    largestPosition: number;
  };
  chart: Array<{
    date: string;
    equity: number | null;
    dailyPnl: number;
    cumulativePnl: number;
    drawdown: number;
    fees: number;
    funding: number;
  }>;
  breakdown: Array<{ symbol: string; pnl: number; trades: number }>;
  monthly: Array<{ month: string; pnl: number }>;
  sessions: Array<{ name: string; trades: number; pnl: number }>;
  recentTrades: Array<{
    id: string;
    date: string;
    symbol: string;
    side: string | null;
    quantity: number;
    entryPrice: number;
    exitPrice: number;
    realizedPnl: number;
    fees: number;
    netPnl: number;
    currency: string;
  }>;
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  dataQuality: {
    source: string;
    lastSyncedAt: string | null;
    historyStart: string | null;
    historyEnd: string | null;
    closedOutcomeMetricsAvailable: boolean;
    equityHistoryAvailable: boolean;
    retentionDays: number;
    recentOutcomeLimit: number;
  };
}

export async function getHostPerformance(days = 30, page = 1, pageSize = 10) {
  const { data } = await apiClient.get<HostPerformanceOverview>("/api/social/host/performance", {
    params: { days, page, page_size: pageSize },
  });
  return data;
}
