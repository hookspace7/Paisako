import { useMemo, useEffect, useState } from "react";
import { usePriceStream } from "../hooks/usePriceStream";
import { getCryptoTickers } from "../api/market";
import { pickLtpForSymbol } from "../utils/chartSymbols";
import { formatPct } from "../utils/format";

const DELTA_TICKERS = [
  { symbol: "DELTA:BTCUSD", label: "BTC" },
  { symbol: "DELTA:ETHUSD", label: "ETH" },
  { symbol: "DELTA:XAUTUSD", label: "Gold" },
] as const;

interface QuoteInfo {
  ltp: number;
  prevClose: number;
}

export default function IndexTicker() {
  const wsSymbols = useMemo(() => DELTA_TICKERS.map((t) => t.symbol), []);
  const prices = usePriceStream(wsSymbols);
  const [quotes, setQuotes] = useState<Record<string, QuoteInfo>>({});

  useEffect(() => {
    let cancelled = false;
    getCryptoTickers(wsSymbols)
      .then((data) => {
        if (cancelled) return;
        const next: Record<string, QuoteInfo> = {};
        for (const item of DELTA_TICKERS) {
          const q = data[item.symbol];
          if (q?.last_price != null) next[item.symbol] = { ltp: q.last_price, prevClose: q.ohlc?.close ?? q.last_price };
        }
        setQuotes(next);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [wsSymbols]);

  return (
    <div className="flex items-center gap-5 overflow-x-auto text-xs tabular-nums">
      {DELTA_TICKERS.map((item) => {
        const quote = quotes[item.symbol];
        const ltp = pickLtpForSymbol(prices, item.symbol) ?? quote?.ltp;
        const prevClose = quote?.prevClose ?? 0;
        const changePct = ltp && prevClose ? ((ltp - prevClose) / prevClose) * 100 : null;
        return (
          <span key={item.symbol} className="flex shrink-0 items-center gap-1.5">
            <span className="font-medium text-ink-subtle">{item.label}</span>
            <span className="font-semibold text-ink">
              {ltp ? ltp.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
            </span>
            {changePct !== null && (
              <span className={changePct >= 0 ? "text-profit" : "text-loss"}>{formatPct(changePct)}</span>
            )}
          </span>
        );
      })}
    </div>
  );
}
