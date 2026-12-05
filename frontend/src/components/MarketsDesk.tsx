import HostMarketTerminal from "./HostMarketTerminal";
import { useAuth } from "../hooks/useAuth";
import { useEffect, useState } from "react";
import { getCryptoUniverse, type CryptoProduct } from "../api/market";
import ChartWithControls from "./ChartWithControls";

const FEATURED = [
  { symbol: "BTCUSD", label: "Bitcoin" }, { symbol: "ETHUSD", label: "Ethereum" },
  { symbol: "SOLUSD", label: "Solana" }, { symbol: "XAUTUSD", label: "Gold" },
];

export default function MarketsDesk() {
  const { user } = useAuth();
  return user?.role === "host" ? <HostMarketTerminal /> : <MarketResearch />;
}

function MarketResearch() {
  const [products, setProducts] = useState<CryptoProduct[]>([]);
  const [symbol, setSymbol] = useState("DELTA:BTCUSD");
  useEffect(() => {
    let cancelled = false;
    getCryptoUniverse().then(rows => { if (!cancelled) setProducts(rows); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return <div className="mx-auto max-w-[1500px] min-w-0">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4">
      <div><p className="text-xs text-slate-500 mb-1">Delta Exchange</p><h1 className="text-2xl font-semibold text-slate-900">Markets</h1></div>
      <span className="text-xs text-slate-500">Crypto &amp; gold perpetuals</span>
    </header>
    <div className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Featured market">{FEATURED.map(item => <button key={item.symbol} type="button" aria-pressed={symbol === `DELTA:${item.symbol}`} onClick={() => setSymbol(`DELTA:${item.symbol}`)}
        className={`px-3 py-2 text-sm rounded-md ${symbol === `DELTA:${item.symbol}` ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{item.label}</button>)}</div>
      <select aria-label="Select market" className="max-w-full border border-slate-200 rounded-md bg-white text-slate-700 text-sm px-3 py-2" value={symbol} onChange={e => setSymbol(e.target.value)}>
        {(products.length ? products : FEATURED).map(item => <option value={`DELTA:${item.symbol}`} key={item.symbol}>{item.symbol}</option>)}
      </select>
    </div>
    <ChartWithControls height={420} symbol={symbol} variant="light" />
  </div>;
}
