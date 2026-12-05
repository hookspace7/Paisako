import { apiClient } from "./client";

export interface Signal {
  id: string;
  symbol: string;
  condition: "above" | "below";
  trigger_price: number;
  action: "BUY" | "SELL";
  quantity: number;
  product: string;
  order_type: string;
  enabled: boolean;
  trade_symbol?: string;
  limit_price?: number;
  stop_loss?: number;
  stop_loss_amount?: number;
  target_profit?: number;
  expiry_type?: string;
  strategy_type?: string;
  entry_time?: string;
  exit_time?: string;
  strategy_market?: string;
  /** simple = notify only; leg = attached trade */
  signal_mode?: "simple" | "leg";
  /** auto | manual (leg only; simple is always notify-only) */
  execution_mode?: "auto" | "manual";
  pending_notification?: boolean;
}

export type CreateSignalBody = {
  symbol: string;
  condition: string;
  trigger_price: number;
  action: string;
  quantity: number;
  product?: string;
  order_type?: string;
  trade_symbol?: string;
  limit_price?: number;
  stop_loss?: number;
  stop_loss_amount?: number;
  target_profit?: number;
  expiry_type?: string;
  strategy_type?: string;
  entry_time?: string;
  exit_time?: string;
  strategy_market?: string;
  signal_mode?: string;
  execution_mode?: string;
};

export const getSignals = async () => {
  const res = await apiClient.get<{ signals: Signal[] }>("/api/signals/");
  return res.data.signals || [];
};

/** Signals with condition met — banner / manual execute */
export const getPendingTriggers = async () => {
  const res = await apiClient.get<{ signals: Signal[] }>("/api/signals/pending-triggers");
  return res.data.signals || [];
};

export const createSignal = async (body: CreateSignalBody) => {
  const res = await apiClient.post<{ signal: Signal }>("/api/signals/", body);
  return res.data.signal;
};

export const patchSignal = async (signalId: string, body: { enabled?: boolean; trigger_price?: number }) => {
  const res = await apiClient.patch<{ signal: Signal }>(`/api/signals/${signalId}`, body);
  return res.data.signal;
};

export const toggleSignal = async (signalId: string, enabled: boolean) => {
  return patchSignal(signalId, { enabled });
};

export const deleteSignal = async (signalId: string) => {
  await apiClient.delete(`/api/signals/${signalId}`);
};

export const dismissTrigger = async (signalId: string) => {
  const res = await apiClient.post<{ signal: Signal }>(`/api/signals/${signalId}/dismiss-trigger`, {});
  return res.data.signal;
};

export const executeSignalTrade = async (signalId: string) => {
  const res = await apiClient.post<{ signal_id: string; order_id: string }>(
    `/api/signals/${signalId}/execute-trade`,
    {}
  );
  return res.data;
};
