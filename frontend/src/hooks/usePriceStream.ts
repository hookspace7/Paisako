import { useEffect, useRef, useState } from "react";
import { getWsUrl } from "../api/client";

export type PriceStreamOptions = {
  /** Called for every successfully parsed WebSocket message (ltp, signal_triggered, etc.) */
  onWsMessage?: (data: Record<string, unknown>) => void;
  /** When set, also subscribe to live SMC FVG/BOS alerts on the same socket. */
  smcWatch?: { symbol: string; interval?: string; pollSeconds?: number } | null;
};

export function usePriceStream(symbols: string[], opts?: PriceStreamOptions) {
  const [prices, setPrices] = useState<Record<string, number>>({});
  const wsRef = useRef<WebSocket | null>(null);
  const symbolsRef = useRef<string[]>([]);
  const onMsgRef = useRef(opts?.onWsMessage);
  onMsgRef.current = opts?.onWsMessage;
  const smcRef = useRef(opts?.smcWatch);
  smcRef.current = opts?.smcWatch;

  useEffect(() => {
    if (symbols.length === 0 && !smcRef.current?.symbol) return;

    const url = getWsUrl();
    const ws = new WebSocket(url);

    ws.onopen = () => {
      if (symbols.length > 0) {
        ws.send(JSON.stringify({ action: "subscribe", symbols }));
      }
      const smc = smcRef.current;
      if (smc?.symbol) {
        ws.send(JSON.stringify({
          action: "smc_subscribe",
          symbol: smc.symbol,
          interval: smc.interval || "5minute",
          poll_seconds: smc.pollSeconds || 30,
        }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as Record<string, unknown>;
        onMsgRef.current?.(data);
        if (data.type === "ltp" && data.data) {
          const prices: Record<string, number> = {};
          for (const [sym, v] of Object.entries(data.data as Record<string, { last_price?: number }>)) {
            if (v?.last_price != null) prices[sym] = v.last_price;
          }
          setPrices((prev) => ({ ...prev, ...prices }));
        }
      } catch {
        // ignore parse errors
      }
    };

    ws.onerror = () => {};
    ws.onclose = () => {};

    wsRef.current = ws;
    symbolsRef.current = symbols;

    return () => {
      if (ws.readyState === WebSocket.OPEN) {
        if (symbols.length > 0) ws.send(JSON.stringify({ action: "unsubscribe" }));
        if (smcRef.current?.symbol) ws.send(JSON.stringify({ action: "smc_unsubscribe" }));
        ws.close();
      }
      wsRef.current = null;
    };
  }, [symbols.join(","), opts?.smcWatch?.symbol, opts?.smcWatch?.interval]);

  return prices;
}
