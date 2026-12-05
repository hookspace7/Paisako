import { useParams, Link } from "react-router-dom";
import { usePriceStream } from "../hooks/usePriceStream";
import { getCryptoTickers } from "../api/market";
import ChartWithControls from "./ChartWithControls";
import { useEffect, useState } from "react";

function money(value: number, currency?: string) {
  const code = currency?.toUpperCase();
  const prefix = !code || ["USD", "USDC", "USDT"].includes(code) ? "$" : code === "INR" ? "₹" : `${code} `;
  return `${prefix}${value.toLocaleString("en-IN")}`;
}

export default function StockChart() {
  const { symbol } = useParams<{ symbol: string }>();
  const displaySymbol = symbol ? decodeURIComponent(symbol) : "DELTA:BTCUSD";
  const prices = usePriceStream([displaySymbol]);
  const lastPrice = prices[displaySymbol];
  const [currency, setCurrency] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    getCryptoTickers([displaySymbol])
      .then((quotes) => {
        if (!cancelled) setCurrency(quotes[displaySymbol]?.currency || Object.values(quotes)[0]?.currency);
      })
      .catch(() => {
        if (!cancelled) setCurrency(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [displaySymbol]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex gap-2 items-center">
          <Link to="/markets" className="text-slate-500 hover:text-slate-900">Markets</Link>
          <h1 className="text-2xl font-bold text-slate-900">{displaySymbol.split(":")[1] || displaySymbol}</h1>
          {lastPrice != null && (
            <span className="text-lg font-mono text-cyan-400">{money(lastPrice, currency)}</span>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <ChartWithControls symbol={displaySymbol} height={450} variant="light" />
      </div>
    </div>
  );
}
