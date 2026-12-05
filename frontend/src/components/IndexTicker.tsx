import { useMemo, useEffect, useState } from "react";
import { usePriceStream } from "../hooks/usePriceStream";
import { getCryptoTickers } from "../api/market";
import { pickLtpForSymbol } from "../utils/chartSymbols";

const DELTA_TICKERS = [
  { symbol: "DELTA:BTCUSD", label: "BTCUSD", wsKey: "DELTA:BTCUSD" },
  { symbol: "DELTA:ETHUSD", label: "ETHUSD", wsKey: "DELTA:ETHUSD" },
  { symbol: "DELTA:XAUTUSD", label: "Gold", wsKey: "DELTA:XAUTUSD" },
] as const;

interface QuoteInfo {
  ltp: number;
  prevClose: number;
}

export default function IndexTicker() {
  const tickerItems = DELTA_TICKERS;
  const wsSymbols = useMemo(() => tickerItems.map((t) => t.symbol), [tickerItems]);
  const prices = usePriceStream(wsSymbols);
  const [quotes, setQuotes] = useState<Record<string, QuoteInfo>>({});

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const allSymbols = tickerItems.map((t) => t.symbol);
        const data = await getCryptoTickers(allSymbols);
        if (cancelled) return;
        const next: Record<string, QuoteInfo> = {};
        for (const idx of tickerItems) {
          const q = data[idx.symbol];
          if (q?.last_price != null) {
            next[idx.symbol] = {
              ltp: q.last_price,
              prevClose: q.ohlc?.close ?? q.last_price,
            };
          }
        }
        setQuotes(next);
      } catch { /* skip */ }
    };
    load();
    return () => { cancelled = true; };
  }, [tickerItems]);

  return (
    <div className="flex items-center gap-5 overflow-x-auto scrollbar-none py-1">
      {tickerItems.map((idx) => {
          const liveLtp = pickLtpForSymbol(prices, idx.symbol);
          const quote = quotes[idx.symbol];
          const ltp = liveLtp ?? quote?.ltp;
          const prevClose = quote?.prevClose ?? 0;
          const change = ltp && prevClose ? ltp - prevClose : 0;
          const changePct = prevClose ? (change / prevClose) * 100 : 0;
          const isUp = change >= 0;

          return (
            <div key={idx.symbol} className="flex items-center gap-2.5 shrink-0">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide">{idx.label}</span>
              <span className="text-sm font-bold tabular-nums text-slate-100">
                {ltp ? ltp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
              </span>
              {ltp && prevClose > 0 && (
                <span className={`text-[11px] font-bold tabular-nums ${isUp ? "text-emerald-400" : "text-red-400"}`}>
                  {isUp ? "+" : ""}{change.toFixed(2)} ({isUp ? "+" : ""}{changePct.toFixed(2)}%)
                  {isUp ? (
                    <svg className="w-3 h-3 inline ml-0.5 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 15l7-7 7 7" /></svg>
                  ) : (
                    <svg className="w-3 h-3 inline ml-0.5 -mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M19 9l-7 7-7-7" /></svg>
                  )}
                </span>
              )}
              <span className="text-slate-700">|</span>
            </div>
          );
      })}
    </div>
  );
}
