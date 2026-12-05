import { apiClient } from "./client";

export interface PlaceOrderRequest {
  symbol: string;
  transaction_type: "BUY" | "SELL";
  quantity: number;
  product?: "MIS" | "CNC" | "NRML";
  order_type?: "MARKET" | "LIMIT" | "SL" | "SL-M";
  price?: number;
  trigger_price?: number;
  validity?: string;
  tag?: string;
}

export interface Order {
  order_id: string;
  status: string;
  tradingsymbol: string;
  exchange: string;
  transaction_type: string;
  quantity: number;
  average_price: number;
  filled_quantity: number;
  pending_quantity: number;
  order_type: string;
  product: string;
  currency?: string;
  limit_price?: number | string;
  trade_id?: string;
  product_symbol?: string;
  side?: string;
  size?: number | string;
  price?: number | string;
}

export const placeOrder = async (body: PlaceOrderRequest) => {
  const res = await apiClient.post<{ order_id: string }>("/api/orders/", body);
  return res.data;
};

export const getOrders = async () => {
  const res = await apiClient.get<{ orders: Order[] }>("/api/orders/");
  return res.data.orders || [];
};

export const getTrades = async () => {
  const res = await apiClient.get<{ trades: Order[] }>("/api/orders/trades/all");
  return res.data.trades || [];
};

export const cancelOrder = async (orderId: string) => {
  await apiClient.delete(`/api/orders/${encodeURIComponent(orderId)}`);
};

export const closePosition = async (body: {
  symbol: string
  transaction_type: "BUY" | "SELL"
  quantity: number
  product?: string
  order_type?: "MARKET" | "LIMIT" | "SL" | "SL-M"
  price?: number
  trigger_price?: number
}) => {
  const res = await apiClient.post<{ order_id: string }>("/api/orders/close", body)
  return res.data
}
