import type { Order } from "./orders";
import { apiClient } from "./client";

export interface Profile {
  user_id: string;
  user_name: string;
  user_shortname: string;
  email: string;
  broker: string;
  exchanges: string[];
  products: string[];
  order_types: string[];
}

export interface MarginSegment {
  enabled: boolean;
  net: number;
  available?: { cash: number; live_balance: number };
  utilised?: { debits: number; exposure: number };
  currency?: string;
  wallets?: Array<{ asset_symbol?: string; symbol?: string; available_balance?: string | number; balance?: string | number }>;
}

export interface Margins {
  equity?: MarginSegment;
  commodity?: MarginSegment;
  delta?: MarginSegment;
}

export interface Holding {
  tradingsymbol: string;
  exchange: string;
  quantity: number;
  average_price: number;
  pnl: number;
  last_price: number;
}

export interface Position {
  tradingsymbol: string;
  exchange: string;
  quantity: number;
  average_price: number;
  pnl: number;
  product: string;
  day_buy_quantity?: number;
  day_sell_quantity?: number;
}

export const getProfile = async () => {
  const res = await apiClient.get<Profile>("/api/account/profile");
  return res.data;
};

export const getMargins = async (segment?: string) => {
  const res = await apiClient.get<Margins>("/api/account/margins", {
    params: segment ? { segment } : {},
  });
  return res.data;
};

export const getHoldings = async () => {
  const res = await apiClient.get<{ holdings: Holding[] }>("/api/account/holdings");
  return res.data.holdings || [];
};

export const getPositions = async () => {
  const res = await apiClient.get<{ positions: Position[] | { net?: Position[]; day?: Position[] } }>("/api/account/positions");
  const positions = res.data.positions;
  if (Array.isArray(positions)) return positions;
  return positions?.net || [];
};

export interface BrokerOverview {
  broker: string;
  profile: Profile & { country?: string; kyc_status?: string };
  balances: {
    currency: string;
    available: number;
    equity: number;
    wallets: Array<{ asset_symbol?: string; symbol?: string; available_balance?: string | number; balance?: string | number }>;
  };
  positions: Array<Position & { last_price?: number; unrealized_pnl?: number; realized_pnl?: number }>;
  trades: Order[];
  orders: Order[];
  pnl: { unrealized: number; realized: number; total: number };
  last_synced_at?: string;
  live?: boolean;
  cached?: boolean;
  errors?: Record<string, string>;
}

export const getBrokerOverview = async () => {
  const res = await apiClient.get<BrokerOverview>("/api/account/overview", { timeout: 45000 });
  return res.data;
};

export interface AccountProfileSettings {
  user_id: string;
  email: string;
  role: "host" | "subscriber";
  created_at: string;
  full_name: string;
  display_name: string;
  username: string;
  profile_photo_url?: string;
  country?: string;
  timezone?: string;
}

export interface AccountPreferences {
  default_allocation_pct: number;
  max_daily_loss: number;
  auto_pause_drawdown_pct: number;
  slippage_tolerance_pct: number;
  notify_trade_executions: boolean;
  notify_price_alerts: boolean;
  notify_copy_updates: boolean;
  notify_marketing: boolean;
}

export interface BrokerConnection {
  broker: string;
  status: string;
  api_key_hint?: string;
  base_url?: string;
  created_at: string;
  last_synced_at?: string;
  last_error?: string;
}

export interface AccountSettingsData {
  profile: AccountProfileSettings;
  preferences: AccountPreferences;
  brokers: BrokerConnection[];
}

export const getAccountSettings = async () =>
  (await apiClient.get<AccountSettingsData>("/api/account/settings")).data;

export const updateAccountProfile = async (body: { full_name: string; country: string; timezone: string }) =>
  (await apiClient.put<{ profile: AccountProfileSettings }>("/api/account/settings/profile", body)).data.profile;

export const updateAccountPreferences = async (body: AccountPreferences) =>
  (await apiClient.put<{ preferences: AccountPreferences }>("/api/account/settings/preferences", body)).data.preferences;

export const unlinkBroker = async (broker: string) =>
  (await apiClient.delete<{ status: string; broker: string }>(`/api/account/brokers/${encodeURIComponent(broker)}`)).data;

export const updateTradingMode = async (trading_mode: 'AUTOMATED' | 'MANUAL' | 'COPY') =>
  (await apiClient.put('/api/account/settings/trading-mode', { trading_mode })).data
