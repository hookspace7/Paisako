import { useState, useEffect, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import { usePriceStream } from "../hooks/usePriceStream";
import { getQuotesBatch, getTechnicals, type TechnicalSnapshot, type CandlePattern } from "../api/market";
import { scanBreakouts, type BreakoutSignal } from "../api/ai";
import { pickLtpForSymbol } from "../utils/chartSymbols";
import SearchBar from "./SearchBar";
import LightweightChart, { type IndicatorConfig } from "./LightweightChart";
import {
  getProfile,
  getMargins,
  getHoldings,
  getPositions,
  type Profile,
  type Margins,
  type Holding,
  type Position,
} from "../api/account";

/* ---------- Constants ---------- */

const INDICES = [
  { id: "nifty", label: "NIFTY 50", symbol: "NSE:NIFTY", underlying: "NIFTY" },
  { id: "banknifty", label: "BANK NIFTY", symbol: "NSE:NIFTYBANK", underlying: "BANKNIFTY" },
  { id: "sensex", label: "SENSEX", symbol: "BSE:SENSEX", underlying: "SENSEX" },
  { id: "finnifty", label: "FIN NIFTY", symbol: "NSE:NIFTY FIN SERVICE", underlying: "FINNIFTY" },
] as const;

const DELTA_MARKETS = [
  { id: "btc", label: "BTCUSD", symbol: "DELTA:BTCUSD", underlying: "BTC" },
  { id: "eth", label: "ETHUSD", symbol: "DELTA:ETHUSD", underlying: "ETH" },
  { id: "gold", label: "Gold", symbol: "DELTA:XAUTUSD", underlying: "XAUT" },
  { id: "sol", label: "SOLUSD", symbol: "DELTA:SOLUSD", underlying: "SOL" },
] as const;

type Market = (typeof INDICES)[number] | (typeof DELTA_MARKETS)[number];
type IndexId = Market["id"];

const DEFAULT_WATCHLIST_KEY = "tradehook_watchlist";
const DEFAULT_WATCHLIST = ["NSE:RELIANCE", "NSE:TCS", "NSE:INFY", "NSE:HDFCBANK", "NSE:SBIN"];
const DELTA_WATCHLIST_KEY = "tradehook_delta_watchlist";
const DELTA_WATCHLIST = ["DELTA:BTCUSD", "DELTA:ETHUSD", "DELTA:XAUTUSD", "DELTA:SOLUSD"];

const CHART_INDICATORS: IndicatorConfig[] = [
  { id: "d-ema9", type: "ema", period: 9, color: "#f59e0b" },
  { id: "d-ema21", type: "ema", period: 21, color: "#8b5cf6" },
  { id: "d-vwap", type: "vwap", color: "#0891b2" },
  { id: "d-vol", type: "volume" },
];

const CHART_INTERVALS = [
  { value: "5minute", label: "5m" },
  { value: "15minute", label: "15m" },
  { value: "60minute", label: "1h" },
  { value: "day", label: "1D" },
] as const;

/* ---------- Helpers ---------- */

function loadWatchlist(key = DEFAULT_WATCHLIST_KEY, fallback = DEFAULT_WATCHLIST): string[] {
  try {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : fallback;
  } catch { return fallback; }
}

function saveWatchlist(list: string[], key = DEFAULT_WATCHLIST_KEY) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* noop */ }
}

function formatMoney(value: number, currency?: string) {
  const code = currency?.toUpperCase();
  const prefix = !code || code === "INR" ? "₹" : ["USD", "USDC", "USDT"].includes(code) ? "$" : `${code} `;
  return `${prefix}${value.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
}

/* ---------- Sub-components ---------- */

function SentimentMeter({ sentiment }: { sentiment: TechnicalSnapshot["sentiment"] }) {
  const total = sentiment.bullish + sentiment.bearish + sentiment.neutral || 1;
  const bullPct = (sentiment.bullish / total) * 100;
  const neutralPct = (sentiment.neutral / total) * 100;
  const bearPct = (sentiment.bearish / total) * 100;

  const overall = sentiment.bullish > sentiment.bearish ? "Bullish" : sentiment.bearish > sentiment.bullish ? "Bearish" : "Neutral";
  const overallColor = overall === "Bullish" ? "text-emerald-600" : overall === "Bearish" ? "text-red-600" : "text-slate-600";

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4 text-xs font-bold">
          <span className="text-red-600">Bearish <span className="text-sm">{sentiment.bearish}</span></span>
          <span className="text-slate-500">Neutral <span className="text-sm">{sentiment.neutral}</span></span>
          <span className="text-emerald-600">Bullish <span className="text-sm">{sentiment.bullish}</span></span>
        </div>
        <span className={`text-xs font-bold ${overallColor}`}>{total} — {overall}</span>
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-slate-100">
        <div className="bg-red-500 transition-all" style={{ width: `${bearPct}%` }} />
        <div className="bg-slate-300 transition-all" style={{ width: `${neutralPct}%` }} />
        <div className="bg-emerald-500 transition-all" style={{ width: `${bullPct}%` }} />
      </div>
    </div>
  );
}

function PivotLevels({ pivots }: { pivots: TechnicalSnapshot["pivots"] }) {
  const levels = [
    { label: "S3", value: pivots.s3, color: "text-red-700 bg-red-50 border-red-200" },
    { label: "S2", value: pivots.s2, color: "text-red-600 bg-red-50 border-red-200" },
    { label: "S1", value: pivots.s1, color: "text-red-500 bg-red-50 border-red-100" },
    { label: "PP", value: pivots.pp, color: "text-slate-700 bg-slate-50 border-slate-200" },
    { label: "R1", value: pivots.r1, color: "text-emerald-500 bg-emerald-50 border-emerald-100" },
    { label: "R2", value: pivots.r2, color: "text-emerald-600 bg-emerald-50 border-emerald-200" },
    { label: "R3", value: pivots.r3, color: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  ];
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {levels.map((l) => (
        <div key={l.label} className={`rounded-lg border p-2 text-center ${l.color}`}>
          <p className="text-[9px] font-bold uppercase">{l.label}</p>
          <p className="text-xs font-bold tabular-nums mt-0.5">{l.value.toLocaleString("en-IN")}</p>
        </div>
      ))}
    </div>
  );
}

function PatternsList({ patterns }: { patterns: CandlePattern[] }) {
  if (!patterns.length) return <p className="text-xs text-slate-400">No recent patterns detected</p>;
  return (
    <div className="space-y-1.5 max-h-40 overflow-y-auto">
      {patterns.map((p, i) => (
        <div key={i} className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <span className={`w-1.5 h-1.5 rounded-full ${p.type === "bullish" ? "bg-emerald-500" : p.type === "bearish" ? "bg-red-500" : "bg-slate-400"}`} />
            <span className="font-medium text-slate-700">{p.name}</span>
          </div>
          <span className="text-slate-400 font-mono text-[10px]">{p.time.slice(0, 16)}</span>
        </div>
      ))}
    </div>
  );
}

function ScannerSignalRow({ signal }: { signal: BreakoutSignal }) {
  const isBull = signal.direction === "bullish";
  return (
    <div className="flex items-center gap-2 py-1.5 border-b border-slate-100 last:border-0">
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isBull ? "bg-emerald-500" : "bg-red-500"}`} />
      <div className="flex-1 min-w-0">
        <p className="text-[11px] font-medium text-slate-700 truncate">{signal.description}</p>
      </div>
      <span className="text-[10px] text-slate-400 font-mono shrink-0">
        {signal.time.slice(11, 16) || signal.time.slice(0, 5)}
      </span>
    </div>
  );
}

/* ---------- Main Dashboard ---------- */

export default function Dashboard() {
  // Account
  const [profile, setProfile] = useState<Profile | null>(null);
  const [margins, setMargins] = useState<Margins | null>(null);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [accountLoading, setAccountLoading] = useState(true);

  // Chart
  const [chartIndex, setChartIndex] = useState<IndexId>("nifty");
  const [chartInterval, setChartInterval] = useState<string>("60minute");

  // Technicals
  const [technicals, setTechnicals] = useState<TechnicalSnapshot | null>(null);
  const [techLoading, setTechLoading] = useState(false);
  const [techTab, setTechTab] = useState<"technicals" | "patterns">("technicals");

  // Watchlist
  const [watchlist, setWatchlist] = useState<string[]>(loadWatchlist);
  const [wlQuotes, setWlQuotes] = useState<Record<string, { ltp: number; prevClose: number }>>({});

  // Scanner
  const [scannerSignals, setScannerSignals] = useState<BreakoutSignal[]>([]);
  const [scannerLoading, setScannerLoading] = useState(false);

  const isDelta = profile?.broker === "delta";
  const visibleMarkets: readonly Market[] = isDelta ? DELTA_MARKETS : INDICES;
  const currentIndex = visibleMarkets.find((i) => i.id === chartIndex) || visibleMarkets[0];
  const allWsSymbols = useMemo(() => [...watchlist, currentIndex.symbol], [watchlist, currentIndex.symbol]);
  const prices = usePriceStream(allWsSymbols);
  const chartLtp = useMemo(() => pickLtpForSymbol(prices, currentIndex.symbol), [prices, currentIndex.symbol]);

  // Load account data
  useEffect(() => {
    setAccountLoading(true);
    Promise.all([
      getProfile().catch(() => null),
      getMargins().catch(() => null),
      getHoldings().catch(() => []),
      getPositions().catch(() => []),
    ]).then(([prof, marg, hold, pos]) => {
      setProfile(prof);
      setMargins(marg);
      setHoldings(Array.isArray(hold) ? hold : []);
      setPositions(Array.isArray(pos) ? pos : Array.isArray((pos as any)?.net) ? (pos as any).net : []);
      if (prof?.broker === "delta") {
        setChartIndex("btc");
        setWatchlist(loadWatchlist(DELTA_WATCHLIST_KEY, DELTA_WATCHLIST));
      }
    }).finally(() => setAccountLoading(false));
  }, []);

  // Load technicals when chart index changes
  useEffect(() => {
    setTechLoading(true);
    setTechnicals(null);
    getTechnicals(currentIndex.symbol)
      .then(setTechnicals)
      .catch(() => {})
      .finally(() => setTechLoading(false));
  }, [currentIndex.symbol]);

  // Load watchlist quotes — single batch call
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!watchlist.length) { setWlQuotes({}); return; }
      try {
        const data = await getQuotesBatch(watchlist);
        if (cancelled) return;
        const next: Record<string, { ltp: number; prevClose: number }> = {};
        for (const sym of watchlist) {
          const q = data[sym];
          if (q?.last_price != null) {
            next[sym] = { ltp: q.last_price, prevClose: q.ohlc?.close ?? q.last_price };
          }
        }
        setWlQuotes(next);
      } catch { /* skip */ }
    };
    load();
    return () => { cancelled = true; };
  }, [watchlist]);

  // Load scanner (top signals for current index)
  const loadScanner = useCallback(async () => {
    if (isDelta) {
      setScannerSignals([]);
      setScannerLoading(false);
      return;
    }
    setScannerLoading(true);
    try {
      const data = await scanBreakouts(currentIndex.symbol, currentIndex.underlying);
      setScannerSignals(data.signals.slice(-15));
    } catch { /* skip */ }
    finally { setScannerLoading(false); }
  }, [currentIndex.symbol, currentIndex.underlying, isDelta]);

  useEffect(() => {
    const timer = setTimeout(loadScanner, 800);
    return () => clearTimeout(timer);
  }, [loadScanner]);

  // Watchlist management
  const addToWatchlist = (sym: string) => {
    if (!watchlist.includes(sym)) {
      const next = [...watchlist, sym];
      setWatchlist(next);
      saveWatchlist(next, isDelta ? DELTA_WATCHLIST_KEY : DEFAULT_WATCHLIST_KEY);
    }
  };
  const removeFromWatchlist = (sym: string) => {
    const next = watchlist.filter((s) => s !== sym);
    setWatchlist(next);
    saveWatchlist(next, isDelta ? DELTA_WATCHLIST_KEY : DEFAULT_WATCHLIST_KEY);
  };

  // Holdings totals
  const safeHoldings = Array.isArray(holdings) ? holdings : [];
  const safePositions = Array.isArray(positions) ? positions : [];
  const holdingsValue = safeHoldings.reduce((s, h) => s + (h.last_price ?? 0) * (h.quantity ?? 0), 0);
  const holdingsInvested = safeHoldings.reduce((s, h) => s + (h.average_price ?? 0) * (h.quantity ?? 0), 0);
  const holdingsPnl = holdingsValue - holdingsInvested;
  const holdingsPnlPct = holdingsInvested > 0 ? (holdingsPnl / holdingsInvested) * 100 : 0;

  // Positions totals
  const positionsPnl = safePositions.reduce((s, p) => s + (p.pnl ?? 0), 0);
  const availableCash = margins?.equity?.available?.cash ?? margins?.delta?.available?.cash ?? 0;
  const cashCurrency = margins?.delta?.currency || "INR";

  return (
    <div className="max-w-[1440px] mx-auto space-y-5 pb-8">
      {/* Top row: Account summary + Holdings */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {accountLoading ? (
          <div className="col-span-full py-6 text-center text-slate-400 text-sm">Loading account...</div>
        ) : (
          <>
            {/* Account */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Account</p>
              <p className="text-lg font-bold text-slate-900 mt-1">{profile?.user_name || "—"}</p>
              <p className="text-xs text-slate-500">{profile?.user_id || profile?.email}</p>
            </div>

            {/* Holdings Value */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Holdings Value</p>
              <p className="text-xl font-bold text-slate-900 mt-1 tabular-nums">
                {formatMoney(holdingsValue, "INR")}
              </p>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-[10px] text-slate-400">Invested: {formatMoney(holdingsInvested, "INR")}</span>
                <span className={`text-[10px] font-bold ${holdingsPnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                  {holdingsPnl >= 0 ? "+" : ""}{formatMoney(holdingsPnl, "INR")}
                  ({holdingsPnlPct >= 0 ? "+" : ""}{holdingsPnlPct.toFixed(2)}%)
                </span>
              </div>
            </div>

            {/* Day P&L */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Day P&L (Positions)</p>
              <p className={`text-xl font-bold mt-1 tabular-nums ${positionsPnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                {positionsPnl >= 0 ? "+" : ""}{formatMoney(positionsPnl, cashCurrency)}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">{safePositions.length} open position{safePositions.length !== 1 ? "s" : ""}</p>
            </div>

            {/* Available Cash */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Available Cash</p>
              <p className="text-xl font-bold text-slate-900 mt-1 tabular-nums">
                {formatMoney(availableCash, cashCurrency)}
              </p>
              <div className="flex gap-2 mt-1.5">
                <Link to="/trade" className="text-[10px] font-bold text-blue-600 hover:text-blue-700">Place Order</Link>
                <Link to="/ai-trader" className="text-[10px] font-bold text-indigo-600 hover:text-indigo-700">AI Signals</Link>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Main content: Chart + Technicals (left) | Watchlist + Scanner (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Left: Chart + Technicals (3 cols) */}
        <div className="lg:col-span-3 space-y-4">
          {/* Chart */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                {visibleMarkets.map((idx) => (
                  <button key={idx.id} type="button" onClick={() => setChartIndex(idx.id)}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-all ${chartIndex === idx.id ? "bg-blue-500 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}>
                    {idx.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                {CHART_INTERVALS.map((ci) => (
                  <button key={ci.value} type="button" onClick={() => setChartInterval(ci.value)}
                    className={`rounded-md px-2 py-1 text-[10px] font-bold transition-all ${chartInterval === ci.value ? "bg-slate-800 text-white" : "text-slate-500 hover:bg-slate-100"}`}>
                    {ci.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="px-2 py-1">
              <LightweightChart
                key={`${currentIndex.symbol}-${chartInterval}`}
                symbol={currentIndex.symbol}
                height={380}
                interval={chartInterval as "5minute" | "15minute" | "60minute" | "day"}
                chartType="candlestick"
                indicators={CHART_INDICATORS}
                liveLtp={chartLtp ?? null}
                theme="light"
              />
            </div>
          </div>

          {/* Technicals Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center gap-1 px-4 py-2.5 border-b border-slate-100">
              {(["technicals", "patterns"] as const).map((tab) => (
                <button key={tab} type="button" onClick={() => setTechTab(tab)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${techTab === tab ? "bg-blue-50 text-blue-700 border border-blue-200" : "text-slate-500 hover:bg-slate-50"}`}>
                  {tab === "technicals" ? "Technicals" : "Patterns & Events"}
                </button>
              ))}
            </div>

            <div className="p-4">
              {techLoading ? (
                <div className="flex items-center justify-center py-6 gap-2">
                  <svg className="w-4 h-4 animate-spin text-blue-500" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                  <span className="text-xs text-slate-400">Loading technicals...</span>
                </div>
              ) : technicals ? (
                techTab === "technicals" ? (
                  <div className="space-y-5">
                    {/* Sentiment Meter */}
                    <SentimentMeter sentiment={technicals.sentiment} />

                    {/* S/R Levels */}
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-2">Support & Resistance (Pivot)</p>
                      <PivotLevels pivots={technicals.pivots} />
                    </div>

                    {/* SMA + RSI row */}
                    <div className="grid grid-cols-3 gap-3">
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="text-[10px] font-bold uppercase text-slate-400">Short Term</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">5 & 20 SMA CrossOver</p>
                        <p className={`text-xs font-bold mt-1 ${technicals.sma_crossover.short_term.status === "bullish" ? "text-emerald-600" : "text-red-600"}`}>
                          {technicals.sma_crossover.short_term.status === "bullish" ? "Bullish" : "Bearish"}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="text-[10px] font-bold uppercase text-slate-400">Long Term</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">20 & 50 SMA CrossOver</p>
                        <p className={`text-xs font-bold mt-1 ${technicals.sma_crossover.long_term.status === "bullish" ? "text-emerald-600" : "text-red-600"}`}>
                          {technicals.sma_crossover.long_term.status === "bullish" ? "Bullish" : "Bearish"}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="text-[10px] font-bold uppercase text-slate-400">RSI (14)</p>
                        <p className={`text-lg font-bold mt-1 tabular-nums ${technicals.rsi.signal === "bullish" ? "text-emerald-600" : technicals.rsi.signal === "bearish" ? "text-red-600" : "text-slate-700"}`}>
                          {technicals.rsi.value ?? "—"}
                        </p>
                        <p className={`text-[10px] font-bold ${technicals.rsi.signal === "bullish" ? "text-emerald-600" : technicals.rsi.signal === "bearish" ? "text-red-600" : "text-slate-500"}`}>
                          {technicals.rsi.signal === "bullish" ? "Bullish" : technicals.rsi.signal === "bearish" ? "Bearish" : "Neutral"}
                        </p>
                      </div>
                    </div>

                    {/* Indicator details */}
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-2">All Indicators</p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {technicals.sentiment.indicators.map((ind, i) => (
                          <div key={i} className="flex items-center gap-2 rounded-lg border border-slate-100 px-2.5 py-2">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${ind.signal === "bullish" ? "bg-emerald-500" : ind.signal === "bearish" ? "bg-red-500" : "bg-slate-400"}`} />
                            <div className="min-w-0">
                              <p className="text-[10px] font-bold text-slate-700 truncate">{ind.name}</p>
                              <p className="text-[9px] text-slate-400 tabular-nums truncate">{ind.value}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-2">Candlestick Patterns</p>
                    <PatternsList patterns={technicals.patterns} />
                  </div>
                )
              ) : (
                <p className="text-xs text-slate-400 text-center py-4">No technical data available</p>
              )}
            </div>
          </div>
        </div>

        {/* Right sidebar (1 col) */}
        <div className="lg:col-span-1 space-y-4">
          {/* Watchlist */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-700">Watchlist</h3>
              <span className="text-[10px] text-slate-400">{watchlist.length} items</span>
            </div>
            <div className="px-3 py-2 border-b border-slate-100">
              <SearchBar placeholder="Add symbol..." onSelect={addToWatchlist} className="!text-xs" />
            </div>
            <div className="divide-y divide-slate-100 max-h-[360px] overflow-y-auto">
              {watchlist.map((sym) => {
                const liveLtp = pickLtpForSymbol(prices, sym);
                const quote = wlQuotes[sym];
                const ltp = liveLtp ?? quote?.ltp;
                const prevClose = quote?.prevClose ?? 0;
                const change = ltp && prevClose ? ltp - prevClose : 0;
                const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;
                const isUp = change >= 0;
                const label = sym.split(":")[1] || sym;

                return (
                  <div key={sym} className="flex items-center justify-between px-4 py-2 hover:bg-slate-50 group">
                    <Link to={`/research/${encodeURIComponent(sym)}`} className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-slate-800 truncate">{label}</p>
                      <p className="text-[10px] text-slate-400">{sym.split(":")[0]}</p>
                    </Link>
                    <div className="text-right shrink-0 mr-2">
                      <p className="text-xs font-bold text-slate-900 tabular-nums">
                        {ltp ? ltp.toLocaleString("en-IN", { minimumFractionDigits: 2 }) : "—"}
                      </p>
                      {ltp && prevClose > 0 && (
                        <p className={`text-[10px] font-bold tabular-nums ${isUp ? "text-emerald-600" : "text-red-600"}`}>
                          {isUp ? "+" : ""}{changePct.toFixed(2)}%
                        </p>
                      )}
                    </div>
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Link to={`/chart/${encodeURIComponent(sym)}`}
                        className="rounded-md bg-blue-50 px-2 py-1 text-[9px] font-bold text-blue-600 hover:bg-blue-100">
                        Chart
                      </Link>
                      <button type="button" onClick={() => removeFromWatchlist(sym)}
                        className="rounded-md bg-red-50 px-1.5 py-1 text-[9px] font-bold text-red-500 hover:bg-red-100">
                        &times;
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live Scanner */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-700 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                Live Scanner
              </h3>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-400">{currentIndex.label}</span>
                <button type="button" onClick={loadScanner} disabled={scannerLoading}
                  className="rounded-md bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-600 hover:bg-slate-200 disabled:opacity-50">
                  {scannerLoading ? "..." : "Refresh"}
                </button>
              </div>
            </div>
            <div className="px-4 py-2 max-h-[300px] overflow-y-auto">
              {scannerSignals.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">
                  {scannerLoading ? "Scanning..." : "No signals — market may be closed"}
                </p>
              ) : (
                [...scannerSignals].reverse().map((sig, i) => (
                  <ScannerSignalRow key={`${sig.time}-${sig.signal_type}-${i}`} signal={sig} />
                ))
              )}
            </div>
            <div className="px-4 py-2 border-t border-slate-100 bg-slate-50">
              <Link to="/ai-trader" className="text-[10px] font-bold text-blue-600 hover:text-blue-700">
                Open AI Signal Agent &rarr;
              </Link>
            </div>
          </div>

          {/* Holdings list */}
          {safeHoldings.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-700">Holdings</h3>
                <span className="text-[10px] text-slate-400">{safeHoldings.length} stocks</span>
              </div>
              <div className="divide-y divide-slate-100 max-h-[250px] overflow-y-auto">
                {safeHoldings.map((h) => {
                  const pnlPct = h.average_price > 0 ? ((h.last_price - h.average_price) / h.average_price) * 100 : 0;
                  const isUp = h.pnl >= 0;
                  return (
                    <div key={h.tradingsymbol} className="flex items-center justify-between px-4 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">{h.tradingsymbol}</p>
                        <p className="text-[10px] text-slate-400">Qty: {h.quantity} | Avg: {formatMoney(h.average_price, "INR")}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className={`text-xs font-bold tabular-nums ${isUp ? "text-emerald-600" : "text-red-600"}`}>
                          {isUp ? "+" : ""}{formatMoney(h.pnl, "INR")}
                        </p>
                        <p className={`text-[10px] font-bold tabular-nums ${isUp ? "text-emerald-500" : "text-red-500"}`}>
                          {isUp ? "+" : ""}{pnlPct.toFixed(2)}%
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Positions list */}
          {safePositions.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-700">Open Positions</h3>
                <span className="text-[10px] text-slate-400">{safePositions.length}</span>
              </div>
              <div className="divide-y divide-slate-100 max-h-[200px] overflow-y-auto">
                {safePositions.map((p) => {
                  const isUp = (p.pnl ?? 0) >= 0;
                  return (
                    <div key={p.tradingsymbol + p.product} className="flex items-center justify-between px-4 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">{p.tradingsymbol}</p>
                        <p className="text-[10px] text-slate-400">{p.product} | Qty: {Math.abs(p.quantity)}</p>
                      </div>
                      <p className={`text-xs font-bold tabular-nums shrink-0 ${isUp ? "text-emerald-600" : "text-red-600"}`}>
                        {isUp ? "+" : ""}{formatMoney(p.pnl ?? 0, cashCurrency)}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
