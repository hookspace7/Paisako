import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import ChartWithControls from "./ChartWithControls";
import AlgoTradingIdeas from "./AlgoTradingIdeas";
import Modal from "./Modal";
import StrategyDetailBars from "./StrategyDetailBars";
import {
  getSignals,
  getPendingTriggers,
  createSignal,
  toggleSignal,
  patchSignal,
  deleteSignal,
  dismissTrigger,
  executeSignalTrade,
  type Signal,
} from "../api/signals";
import type { PriceLineDragPayload } from "./LightweightChart";
import { searchInstruments, getQuote, type SearchResult } from "../api/market";
import OptionChainSearch from "./OptionChainSearch";
import { formatOptionSymbol, isOptionSymbol } from "../utils/formatOptionSymbol";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { usePriceStream } from "../hooks/usePriceStream";
import { chartSymbolsEquivalent, pickLtpForSymbol } from "../utils/chartSymbols";

type TriggerAlert = {
  signal_id: string;
  signal_mode: "simple" | "leg";
  execution_mode: "auto" | "manual";
  message: string;
};

function alertFromPendingSignal(s: Signal): TriggerAlert {
  const sm = (s.signal_mode || "leg") as "simple" | "leg";
  const ex = (s.execution_mode || "manual") as "auto" | "manual";
  return {
    signal_id: s.id,
    signal_mode: sm,
    execution_mode: ex,
    message:
      sm === "simple"
        ? `Price alert: ${s.symbol} — condition met`
        : `Ready: ${s.action} × ${s.quantity} on ${isOptionSymbol(s.trade_symbol || s.symbol) ? formatOptionSymbol(s.trade_symbol || s.symbol) : s.trade_symbol || s.symbol}`,
  };
}

const INDICES = [
  { id: "nifty", label: "Nifty 50", symbol: "NSE:NIFTY", key: "NSE:NIFTY", short: "Nifty" },
  { id: "sensex", label: "Sensex", symbol: "BSE:SENSEX", key: "BSE:SENSEX", short: "Sensex" },
  { id: "banknifty", label: "Bank Nifty", symbol: "NSE:NIFTYBANK", key: "NSE:NIFTYBANK", short: "Bank" },
  { id: "finnifty", label: "Fin Nifty", symbol: "NSE:NIFTY FIN SERVICE", key: "NSE:NIFTY FIN SERVICE", short: "Fin" },
  { id: "midcap", label: "Midcap Nifty", symbol: "NSE:MIDCPNIFTY", key: "NSE:MIDCPNIFTY", short: "Mid" },
] as const;

type IndexId = (typeof INDICES)[number]["id"];

const MARKET_CATEGORIES = [
  {
    id: "indices_wm" as const,
    label: "Weekly & Monthly",
    sub: "NIFTY · SENSEX",
    indexIds: ["nifty", "sensex"] as readonly IndexId[],
    defaultExpiry: "Weekly" as const,
  },
  {
    id: "indices_mo" as const,
    label: "Monthly focus",
    sub: "MIDCP · BANK NIFTY · FIN NIFTY",
    indexIds: ["midcap", "banknifty", "finnifty"] as readonly IndexId[],
    defaultExpiry: "Monthly" as const,
  },
  {
    id: "stocks" as const,
    label: "Stocks",
    sub: "Cash / F&O · broad universe",
    indexIds: ["nifty", "sensex", "banknifty", "finnifty", "midcap"] as readonly IndexId[],
    defaultExpiry: "Weekly" as const,
  },
  {
    id: "delta" as const,
    label: "Delta Exchange",
    sub: "BTC · ETH — preview",
    indexIds: [] as readonly IndexId[],
    defaultExpiry: "Weekly" as const,
  },
];

type MarketCategoryId = (typeof MARKET_CATEGORIES)[number]["id"];

const INDICATORS = ["RSI", "MACD", "Stochastic", "Bollinger Bands", "EMA Crossover", "Volume"] as const;

const DROPDOWN_Z = "z-[200]";
const SEARCH_LIMIT = 10;

export default function AlgoSignals() {
  const [selectedIndex, setSelectedIndex] = useState<IndexId>("nifty");
  const [signals, setSignals] = useState<Signal[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [viewSignal, setViewSignal] = useState<Signal | null>(null);
  const [createTab, setCreateTab] = useState<"price" | "script">("price");

  const [symbol, setSymbol] = useState("");
  const [condition, setCondition] = useState<"above" | "below">("above");
  const [triggerPrice, setTriggerPrice] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchingWatch, setSearchingWatch] = useState(false);

  const [tradeSymbol, setTradeSymbol] = useState("");
  const [tradeSearchResults, setTradeSearchResults] = useState<SearchResult[]>([]);
  const [searchingTrade, setSearchingTrade] = useState(false);

  const [optionType, setOptionType] = useState<"PE" | "CE">("CE");
  const [action, setAction] = useState<"BUY" | "SELL">("BUY");
  const [quantity, setQuantity] = useState(1);
  const [product, setProduct] = useState<"MIS" | "CNC">("MIS");
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT">("MARKET");
  const [limitPrice, setLimitPrice] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [stopLossAmount, setStopLossAmount] = useState("");
  const [targetProfit, setTargetProfit] = useState("");
  const [expiryType, setExpiryType] = useState<"Weekly" | "Monthly" | "">("Weekly");

  const [marketCategory, setMarketCategory] = useState<MarketCategoryId>("indices_wm");
  const [strategyModalIndex, setStrategyModalIndex] = useState<IndexId>("nifty");
  const [strategyType, setStrategyType] = useState<"intraday" | "positional">("intraday");
  const [entryTime, setEntryTime] = useState("09:35");
  const [exitTime, setExitTime] = useState("15:15");

  const [creating, setCreating] = useState(false);
  const [signalMode, setSignalMode] = useState<"simple" | "leg">("leg");
  const [executionMode, setExecutionMode] = useState<"auto" | "manual">("auto");
  const [triggerAlerts, setTriggerAlerts] = useState<TriggerAlert[]>([]);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [execFlash, setExecFlash] = useState("");
  const execFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [scriptIndicator, setScriptIndicator] = useState<(typeof INDICATORS)[number]>("RSI");
  const [scriptCondition, setScriptCondition] = useState<"above" | "below">("above");
  const [scriptValue, setScriptValue] = useState("");
  const [scriptSymbol, setScriptSymbol] = useState("");

  const debouncedSymbol = useDebouncedValue(symbol.trim(), 280);
  const debouncedTrade = useDebouncedValue(tradeSymbol.trim(), 280);

  const currentIndex = INDICES.find((i) => i.id === selectedIndex)!;
  const chartSymbol = currentIndex?.symbol || "NSE:NIFTY";

  const watchSymbols = useMemo(() => {
    const set = new Set<string>();
    for (const s of signals) {
      if (s.enabled && s.symbol?.trim()) set.add(s.symbol.trim());
    }
    if (chartSymbol) set.add(chartSymbol);
    return Array.from(set);
  }, [signals, chartSymbol]);

  const loadSignalsRef = useRef<() => Promise<void>>(async () => {});

  const loadSignals = async () => {
    try {
      const [data, pending] = await Promise.all([getSignals(), getPendingTriggers()]);
      setSignals(Array.isArray(data) ? data : []);
      setTriggerAlerts(pending.map(alertFromPendingSignal));
    } catch {
      setSignals([]);
    } finally {
      setLoading(false);
    }
  };

  loadSignalsRef.current = loadSignals;

  const onWsMessage = useCallback((data: Record<string, unknown>) => {
    if (data.type === "signal_triggered") {
      const signal_id = String(data.signal_id ?? "");
      if (!signal_id) return;
      setTriggerAlerts((prev) => {
        const m = new Map(prev.map((a) => [a.signal_id, a]));
        m.set(signal_id, {
          signal_id,
          signal_mode: ((data.signal_mode as string) || "leg") === "simple" ? "simple" : "leg",
          execution_mode: ((data.execution_mode as string) || "manual") === "auto" ? "auto" : "manual",
          message: String(data.message ?? "Condition met"),
        });
        return Array.from(m.values());
      });
    }
    if (data.type === "signal_executed") {
      const sid = String(data.signal_id ?? "");
      if (sid) setTriggerAlerts((prev) => prev.filter((a) => a.signal_id !== sid));
      const oid = data.order_id != null ? String(data.order_id) : "";
      setExecFlash(oid ? `Order placed — id ${oid}` : "Order placed");
      if (execFlashTimer.current) clearTimeout(execFlashTimer.current);
      execFlashTimer.current = setTimeout(() => setExecFlash(""), 6000);
      void loadSignalsRef.current();
    }
  }, []);

  const streamPrices = usePriceStream(watchSymbols, { onWsMessage });

  const chartSignalPriceLines = useMemo(
    () =>
      signals
        .filter((s) => chartSymbolsEquivalent(s.symbol, chartSymbol))
        .map((s) => ({
          id: `sig-${s.id}`,
          price: s.trigger_price,
          label: `${s.condition === "above" ? "↑" : "↓"} ₹${s.trigger_price.toLocaleString("en-IN")}`,
          color: s.condition === "above" ? "#16a34a" : "#dc2626",
          draggable: true,
          signalId: s.id,
        })),
    [signals, chartSymbol]
  );

  const liveChartLtp = useMemo(() => pickLtpForSymbol(streamPrices, chartSymbol), [streamPrices, chartSymbol]);

  const handleSignalPriceLineDragEnd = useCallback(async (payload: PriceLineDragPayload) => {
    if (!payload.signalId) return;
    try {
      await patchSignal(payload.signalId, { trigger_price: payload.price });
      await loadSignalsRef.current();
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    loadSignals();
  }, []);

  useEffect(() => {
    return () => {
      if (execFlashTimer.current) clearTimeout(execFlashTimer.current);
    };
  }, []);

  useEffect(() => {
    const key = currentIndex?.key || "NSE:NIFTY";
    setScriptSymbol(key);
    setSymbol(key);
    setTradeSymbol(key);
  }, [selectedIndex]);

  useEffect(() => {
    if (!debouncedSymbol || debouncedSymbol.length < 1) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    setSearchingWatch(true);
    searchInstruments(debouncedSymbol)
      .then((r) => {
        if (!cancelled) setSearchResults(r.slice(0, SEARCH_LIMIT));
      })
      .catch(() => {
        if (!cancelled) setSearchResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearchingWatch(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSymbol]);

  useEffect(() => {
    if (!debouncedTrade || debouncedTrade.length < 1) {
      setTradeSearchResults([]);
      return;
    }
    let cancelled = false;
    setSearchingTrade(true);
    searchInstruments(debouncedTrade)
      .then((r) => {
        if (!cancelled) setTradeSearchResults(r.slice(0, SEARCH_LIMIT));
      })
      .catch(() => {
        if (!cancelled) setTradeSearchResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearchingTrade(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedTrade]);

  const applyModalIndex = (id: IndexId) => {
    setStrategyModalIndex(id);
    const k = INDICES.find((i) => i.id === id)!.key;
    setSymbol(k);
    setTradeSymbol(k);
  };

  const openCreateModal = () => {
    setMessage("");
    setSignalMode("leg");
    setExecutionMode("auto");
    setMarketCategory("indices_wm");
    setExpiryType("Weekly");
    setStrategyType("intraday");
    setEntryTime("09:35");
    setExitTime("15:15");
    setStrategyModalIndex(selectedIndex);
    const k = currentIndex.key;
    setSymbol(k);
    setTradeSymbol(k);
    setCreateModalOpen(true);
  };

  const closeCreateModal = () => {
    setCreateModalOpen(false);
    setMessage("");
  };

  const resetFormAfterCreate = () => {
    setTriggerPrice("");
    setLimitPrice("");
    setStopLoss("");
    setStopLossAmount("");
    setTargetProfit("");
  };

  const selectSymbol = (key: string) => {
    setSymbol(key);
    setSearchResults([]);
  };

  const selectTradeSymbol = (key: string, ltp?: number) => {
    setTradeSymbol(key);
    setTradeSearchResults([]);
    if (orderType === "LIMIT" && ltp != null) setLimitPrice(String(ltp));
  };

  useEffect(() => {
    if (orderType !== "LIMIT" || !tradeSymbol.trim()) return;
    let cancelled = false;
    const fetchLtp = async () => {
      try {
        const q = await getQuote(tradeSymbol.trim());
        const lp = q?.last_price;
        if (!cancelled && lp != null && limitPrice === "") setLimitPrice(String(lp));
      } catch {
        /* ignore */
      }
    };
    fetchLtp();
    return () => {
      cancelled = true;
    };
  }, [orderType, tradeSymbol]);

  const handleDismissBanner = async (signalId: string) => {
    try {
      await dismissTrigger(signalId);
      setTriggerAlerts((prev) => prev.filter((a) => a.signal_id !== signalId));
      await loadSignals();
    } catch {
      /* ignore */
    }
  };

  const handleExecuteBanner = async (signalId: string) => {
    setExecutingId(signalId);
    try {
      await executeSignalTrade(signalId);
      setTriggerAlerts((prev) => prev.filter((a) => a.signal_id !== signalId));
      setExecFlash("Trade executed");
      if (execFlashTimer.current) clearTimeout(execFlashTimer.current);
      execFlashTimer.current = setTimeout(() => setExecFlash(""), 6000);
      await loadSignals();
    } catch {
      setExecFlash("Could not execute trade — check signal is manual leg and still pending");
      if (execFlashTimer.current) clearTimeout(execFlashTimer.current);
      execFlashTimer.current = setTimeout(() => setExecFlash(""), 8000);
    } finally {
      setExecutingId(null);
    }
  };

  const handleCreate = async () => {
    const sym = symbol.trim();
    if (!sym) {
      setMessage("Enter watch symbol");
      return;
    }
    const price = parseFloat(triggerPrice);
    if (isNaN(price) || price <= 0) {
      setMessage("Enter valid trigger price");
      return;
    }
    const tradeSym = tradeSymbol.trim() || sym;
    if (signalMode === "leg") {
      if (quantity < 1) {
        setMessage("Quantity must be at least 1");
        return;
      }
      if (orderType === "LIMIT") {
        const lp = parseFloat(limitPrice);
        if (isNaN(lp) || lp <= 0) {
          setMessage("Enter valid limit price for LIMIT order");
          return;
        }
      }
    }
    setCreating(true);
    setMessage("");
    try {
      const isSimple = signalMode === "simple";
      const ot = isSimple ? "MARKET" : orderType;
      const body = {
        symbol: sym,
        condition,
        trigger_price: price,
        action,
        quantity: isSimple ? 1 : quantity,
        product,
        order_type: ot,
        trade_symbol: isSimple ? undefined : tradeSym !== sym ? tradeSym : undefined,
        limit_price: !isSimple && orderType === "LIMIT" && limitPrice ? parseFloat(limitPrice) : undefined,
        stop_loss: isSimple ? undefined : stopLoss ? parseFloat(stopLoss) : undefined,
        stop_loss_amount: isSimple ? undefined : stopLossAmount ? parseFloat(stopLossAmount) : undefined,
        target_profit: isSimple ? undefined : targetProfit ? parseFloat(targetProfit) : undefined,
        expiry_type: expiryType || undefined,
        signal_mode: signalMode,
        execution_mode: signalMode === "leg" ? executionMode : "manual",
      };
      await createSignal({
        ...body,
        strategy_type: strategyType,
        entry_time: entryTime || undefined,
        exit_time: exitTime || undefined,
        strategy_market: marketCategory,
      });
      setMessage("Strategy created.");
      resetFormAfterCreate();
      await loadSignals();
      closeCreateModal();
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setMessage(d || "Failed to create signal");
    } finally {
      setCreating(false);
    }
  };

  const handleCreateScriptSignal = async () => {
    const val = parseFloat(scriptValue);
    if (isNaN(val)) {
      setMessage("Enter valid indicator value");
      return;
    }
    setMessage(
      "Indicator rule saved locally. When " +
        scriptIndicator +
        " " +
        scriptCondition +
        " " +
        scriptValue +
        " — backend execution coming soon."
    );
  };

  const handleToggle = async (id: string, enabled: boolean) => {
    try {
      await toggleSignal(id, enabled);
      await loadSignals();
      if (viewSignal?.id === id) setViewSignal({ ...viewSignal, enabled });
    } catch {
      // ignore
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteSignal(id);
      await loadSignals();
      if (viewSignal?.id === id) setViewSignal(null);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {(triggerAlerts.length > 0 || execFlash) && (
        <div
          className={`rounded-2xl border-2 border-amber-500 bg-amber-50/95 p-4 space-y-3 shadow-lg shadow-amber-500/15 ${
            triggerAlerts.length > 0 ? "animate-signal-blink" : ""
          }`}
        >
          {execFlash ? (
            <p className="text-sm font-semibold text-emerald-800 border-b border-amber-200/80 pb-2">{execFlash}</p>
          ) : null}
          {triggerAlerts.map((a) => (
            <div
              key={a.signal_id}
              className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-amber-200/60 last:border-0 last:pb-0 pb-3"
            >
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-amber-900/80">
                  {a.signal_mode === "simple" ? "Simple signal" : "Leg strategy"}{" "}
                  {a.signal_mode === "leg" && a.execution_mode === "manual" ? "· Manual" : null}
                </p>
                <p className="text-sm font-medium text-amber-950 mt-1">{a.message}</p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDismissBanner(a.signal_id)}
                  className="rounded-lg border border-amber-700/30 bg-white px-3 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100/80"
                >
                  Dismiss
                </button>
                {a.signal_mode === "leg" && a.execution_mode === "manual" ? (
                  <button
                    type="button"
                    disabled={executingId === a.signal_id}
                    onClick={() => void handleExecuteBanner(a.signal_id)}
                    className="rounded-lg bg-[#003F5C] px-3 py-2 text-xs font-semibold text-white hover:bg-[#005a82] disabled:opacity-50"
                  >
                    {executingId === a.signal_id ? "Placing…" : "Execute trade"}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Algo Trading</h1>
          <p className="mt-1 text-sm text-slate-600 max-w-xl">
            Live LTP updates the chart. Strategies for the selected index appear as draggable lines. All signals stay
            listed beside the chart.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-500 px-5 py-3 font-semibold text-white shadow-md shadow-blue-500/25 hover:bg-blue-600 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          New strategy
        </button>
      </div>

      <AlgoTradingIdeas variant="light" />

      <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
        <div className="flex flex-col gap-6 xl:flex-row xl:items-stretch">
          {/* Chart column */}
          <div className="flex-1 min-w-0 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Index & live chart</p>
              <p className="text-xs text-slate-400 hidden sm:block">Tap index to switch · lines on chart = that index</p>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-thin snap-x snap-mandatory">
              {INDICES.map((idx) => (
                <button
                  key={idx.id}
                  type="button"
                  onClick={() => setSelectedIndex(idx.id)}
                  className={`snap-start shrink-0 min-w-[100px] rounded-xl border px-3 py-2.5 text-left transition-all ${
                    selectedIndex === idx.id
                      ? "border-blue-500 bg-blue-50 text-blue-900 shadow-sm ring-1 ring-blue-200"
                      : "border-slate-200 bg-slate-50/80 text-slate-700 hover:border-slate-300 hover:bg-white"
                  }`}
                >
                  <p className="font-semibold text-sm">{idx.short}</p>
                  <p className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[120px]" title={idx.label}>
                    {idx.label}
                  </p>
                </button>
              ))}
            </div>
            <div className="rounded-xl overflow-hidden bg-slate-50 border border-slate-200 min-h-[320px] sm:min-h-[400px]">
              <ChartWithControls
                symbol={chartSymbol}
                height={440}
                variant="light"
                defaultTriggerPrice={triggerPrice}
                signalPriceLines={chartSignalPriceLines}
                liveLtp={liveChartLtp ?? null}
                onSignalPriceLineDragEnd={handleSignalPriceLineDragEnd}
                onCreateSignalFromLine={(price, cond) => {
                  setTriggerPrice(String(price));
                  setCondition(cond);
                  setCreateTab("price");
                  setStrategyModalIndex(selectedIndex);
                  setSymbol(currentIndex.key);
                  setTradeSymbol(currentIndex.key);
                  openCreateModal();
                }}
              />
            </div>
          </div>

          {/* Strategies sidebar — all signals */}
          <aside className="w-full shrink-0 xl:w-[min(100%,380px)] xl:border-l xl:border-slate-200 xl:pl-6 flex flex-col min-h-0">
            <h2 className="font-semibold text-slate-800 text-lg">Your strategies</h2>
            <p className="text-xs text-slate-500 mb-3">
              All signals · green/red on chart when watch matches <span className="font-mono">{chartSymbol}</span>
            </p>
            <div className="flex-1 overflow-y-auto max-h-[70vh] xl:max-h-[calc(100vh-10rem)] space-y-3 pr-1 -mr-1">
              {loading ? (
                <div className="flex items-center gap-2 py-12 justify-center text-slate-500">
                  <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  Loading…
                </div>
              ) : signals.length === 0 ? (
                <div className="py-10 text-center rounded-xl bg-slate-50 border border-dashed border-slate-200">
                  <p className="text-slate-600 font-medium text-sm">No strategies yet</p>
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="mt-3 text-sm font-medium text-blue-600 hover:text-blue-700"
                  >
                    Create your first →
                  </button>
                </div>
              ) : (
                signals.map((s) => (
                  <div
                    key={s.id}
                    className={`rounded-xl border p-3 transition-all hover:shadow-md ${
                      s.enabled
                        ? "border-slate-200 bg-gradient-to-br from-white to-slate-50/80"
                        : "border-slate-100 bg-slate-50/50 opacity-90"
                    } ${chartSymbolsEquivalent(s.symbol, chartSymbol) ? "ring-1 ring-blue-200" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded ${
                          s.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {s.enabled ? "On" : "Off"}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                          (s.signal_mode || "leg") === "simple"
                            ? "bg-violet-100 text-violet-800"
                            : "bg-sky-100 text-sky-800"
                        }`}
                      >
                        {(s.signal_mode || "leg") === "simple"
                          ? "Alert"
                          : s.execution_mode === "manual"
                            ? "Leg · Manual"
                            : "Leg · Auto"}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                          s.condition === "above" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                        }`}
                      >
                        {s.condition === "above" ? "Breakout" : "Breakdown"}
                      </span>
                    </div>
                    <p className="mt-2 font-semibold text-slate-900 line-clamp-2 text-xs leading-snug">
                      {isOptionSymbol(s.trade_symbol || s.symbol)
                        ? formatOptionSymbol(s.trade_symbol || s.symbol)
                        : s.trade_symbol || s.symbol}
                    </p>
                    <p className="text-[10px] text-slate-500 font-mono mt-1 truncate" title={s.symbol}>
                      Watch: {s.symbol}
                    </p>
                    <p className="mt-1 text-xs text-slate-600 font-mono">
                      Trigger @ ₹{s.trigger_price.toLocaleString("en-IN")} · {s.action} ×{s.quantity}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setViewSignal(s)}
                        className="flex-1 min-w-[72px] rounded-lg bg-slate-100 px-2 py-1.5 text-[10px] font-semibold text-slate-800 hover:bg-slate-200"
                      >
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggle(s.id, !s.enabled)}
                        className={`rounded-lg px-2 py-1.5 text-[10px] font-semibold ${
                          s.enabled
                            ? "bg-emerald-500 text-white hover:bg-emerald-600"
                            : "bg-white border border-slate-200 text-slate-700"
                        }`}
                      >
                        {s.enabled ? "Pause" : "Resume"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(s.id)}
                        className="rounded-lg px-2 py-1.5 text-[10px] font-semibold text-red-600 hover:bg-red-50"
                      >
                        Del
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      </div>

      <Modal
        open={createModalOpen}
        onClose={closeCreateModal}
        title="New Strategy"
        variant="strategy"
        wide
        headerBadge="Algo Trading"
      >
        <div className="mb-4 flex gap-1 overflow-x-auto pb-1 border-b border-[#0a4d6e]/10">
          {MARKET_CATEGORIES.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMarketCategory(tab.id);
                setExpiryType(tab.defaultExpiry);
                if (tab.id === "delta") {
                  setStrategyModalIndex("nifty");
                  return;
                }
                const firstId = tab.indexIds[0];
                if (firstId) applyModalIndex(firstId);
              }}
              className={`shrink-0 rounded-t-lg border-b-2 px-3 py-2.5 text-left transition-all sm:px-4 ${
                marketCategory === tab.id
                  ? "border-[#00AEEF] bg-white text-[#003F5C] shadow-sm"
                  : "border-transparent text-slate-500 hover:bg-white/60 hover:text-slate-700"
              }`}
            >
              <span className="block text-xs font-bold leading-tight">{tab.label}</span>
              <span className="mt-0.5 block text-[10px] text-slate-400 leading-tight">{tab.sub}</span>
            </button>
          ))}
        </div>

        {createTab === "price" && (
          <div className="mb-5 rounded-xl border border-[#00AEEF]/25 bg-white p-4 shadow-sm space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                  Expiry
                </label>
                <select
                  value={expiryType}
                  onChange={(e) => setExpiryType(e.target.value as "Weekly" | "Monthly" | "")}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-[#003F5C] focus:border-[#00AEEF] focus:ring-1 focus:ring-[#00AEEF]/40"
                >
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                  Index
                </label>
                <select
                  value={strategyModalIndex}
                  onChange={(e) => applyModalIndex(e.target.value as IndexId)}
                  disabled={marketCategory === "delta"}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-[#003F5C] focus:border-[#00AEEF] focus:ring-1 focus:ring-[#00AEEF]/40 disabled:opacity-50"
                >
                  {marketCategory === "delta" ? (
                    <option value="nifty">— Use search —</option>
                  ) : (
                    INDICES.filter((idx) =>
                      (MARKET_CATEGORIES.find((c) => c.id === marketCategory)?.indexIds || []).includes(idx.id)
                    ).map((idx) => (
                      <option key={idx.id} value={idx.id}>
                        {idx.label}
                      </option>
                    ))
                  )}
                </select>
                <p className="mt-1 text-[10px] text-slate-400">Watch & trade default to this symbol</p>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                  Entry time
                </label>
                <input
                  type="time"
                  value={entryTime}
                  onChange={(e) => setEntryTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-mono text-[#003F5C] focus:border-[#00AEEF] focus:ring-1 focus:ring-[#00AEEF]/40"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                  Exit time
                </label>
                <input
                  type="time"
                  value={exitTime}
                  onChange={(e) => setExitTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-mono text-[#003F5C] focus:border-[#00AEEF] focus:ring-1 focus:ring-[#00AEEF]/40"
                />
              </div>
            </div>

            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-2">Strategy type</p>
              <div className="flex rounded-full bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setStrategyType("intraday")}
                  className={`flex-1 rounded-full py-2 text-xs font-semibold transition-all ${
                    strategyType === "intraday"
                      ? "bg-[#00AEEF] text-white shadow"
                      : "text-slate-600 hover:text-slate-800"
                  }`}
                >
                  Intraday
                </button>
                <button
                  type="button"
                  onClick={() => setStrategyType("positional")}
                  className={`flex-1 rounded-full py-2 text-xs font-semibold transition-all ${
                    strategyType === "positional"
                      ? "bg-[#003F5C] text-white shadow"
                      : "text-slate-600 hover:text-slate-800"
                  }`}
                >
                  Positional
                </button>
              </div>
            </div>

            {strategyType === "intraday" && (
              <div className="flex gap-2 rounded-lg border border-amber-200/80 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-900">
                <span className="text-amber-600 shrink-0">ⓘ</span>
                <p>
                  Intraday signals are intended to run only after your <strong>entry time</strong> and within your
                  session until <strong>exit time</strong> (full scheduling on execution server).
                </p>
              </div>
            )}
          </div>
        )}

        <div className="mb-5 flex gap-2">
          <button
            type="button"
            onClick={() => setCreateTab("price")}
            className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all ${
              createTab === "price"
                ? "bg-[#003F5C] text-white shadow-md"
                : "bg-white border border-slate-200 text-slate-600 hover:border-[#00AEEF]/50"
            }`}
          >
            Price trigger
          </button>
          <button
            type="button"
            onClick={() => setCreateTab("script")}
            className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all ${
              createTab === "script"
                ? "bg-[#003F5C] text-white shadow-md"
                : "bg-white border border-slate-200 text-slate-600 hover:border-[#00AEEF]/50"
            }`}
          >
            Indicator (beta)
          </button>
        </div>

        {createTab === "price" ? (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-3 shadow-sm">
              <h3 className="text-sm font-semibold text-[#003F5C] flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-100 text-amber-800 text-xs font-bold">
                  1
                </span>
                When price triggers
              </h3>
              <p className="text-xs text-slate-500">Search as you type — index above keeps watch & trade on the same symbol.</p>
              <div className="relative">
                <label className="block text-xs font-medium text-slate-600 mb-1">Watch symbol</label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Type NIFTY, RELIANCE, index name…"
                    value={symbol}
                    onChange={(e) => setSymbol(e.target.value)}
                    onBlur={() => setTimeout(() => setSearchResults([]), 200)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-sm focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                  />
                  {searchingWatch && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">Searching…</span>
                  )}
                </div>
                {searchResults.length > 0 && (
                  <div
                    className={`absolute top-full left-0 right-0 mt-1 rounded-xl border border-slate-200 bg-white shadow-lg max-h-40 overflow-y-auto ${DROPDOWN_Z}`}
                  >
                    {searchResults.map((r) => (
                      <button
                        key={r.key || `${r.exchange}:${r.tradingsymbol}`}
                        type="button"
                        onClick={() => selectSymbol(r.key || `${r.exchange}:${r.tradingsymbol}`)}
                        className="block w-full text-left px-3 py-2.5 hover:bg-slate-50 text-sm text-slate-700 border-b border-slate-50 last:border-0"
                      >
                        {r.exchange}:{r.tradingsymbol} {r.name ? <span className="text-slate-400">— {r.name}</span> : null}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => applyModalIndex(strategyModalIndex)}
                  className="mt-2 text-xs font-semibold text-[#00AEEF] hover:text-[#003F5C]"
                >
                  ↺ Reset watch & trade to selected index
                </button>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Trigger price</label>
                <input
                  type="number"
                  step="0.05"
                  placeholder="e.g. 25000"
                  value={triggerPrice}
                  onChange={(e) => setTriggerPrice(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCondition("above")}
                  className={`flex-1 py-2 rounded-xl text-sm font-medium ${
                    condition === "above" ? "bg-emerald-500 text-white" : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  Breakout ↑
                </button>
                <button
                  type="button"
                  onClick={() => setCondition("below")}
                  className={`flex-1 py-2 rounded-xl text-sm font-medium ${
                    condition === "below" ? "bg-red-500 text-white" : "bg-white border border-slate-200 text-slate-600"
                  }`}
                >
                  Breakdown ↓
                </button>
              </div>
            </section>

            <section className="rounded-xl border border-violet-200/90 bg-violet-50/60 p-4 space-y-3 shadow-sm">
              <h3 className="text-sm font-semibold text-[#003F5C]">What happens when the trigger hits?</h3>
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={() => setSignalMode("simple")}
                  className={`flex-1 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition-all ${
                    signalMode === "simple"
                      ? "border-violet-500 bg-white text-[#003F5C] shadow-sm"
                      : "border-slate-200 bg-white/70 text-slate-600 hover:border-violet-300"
                  }`}
                >
                  Simple signal
                  <span className="block text-[10px] font-normal text-slate-500 mt-0.5">Alert only — no auto order</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSignalMode("leg")}
                  className={`flex-1 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition-all ${
                    signalMode === "leg"
                      ? "border-violet-500 bg-white text-[#003F5C] shadow-sm"
                      : "border-slate-200 bg-white/70 text-slate-600 hover:border-violet-300"
                  }`}
                >
                  Leg strategy
                  <span className="block text-[10px] font-normal text-slate-500 mt-0.5">Attach a trade below</span>
                </button>
              </div>
              {signalMode === "leg" && (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-2">Execution</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setExecutionMode("auto")}
                      className={`flex-1 py-2 rounded-xl text-xs font-semibold ${
                        executionMode === "auto" ? "bg-[#003F5C] text-white" : "bg-white border border-slate-200 text-slate-600"
                      }`}
                    >
                      Auto place order
                    </button>
                    <button
                      type="button"
                      onClick={() => setExecutionMode("manual")}
                      className={`flex-1 py-2 rounded-xl text-xs font-semibold ${
                        executionMode === "manual" ? "bg-[#003F5C] text-white" : "bg-white border border-slate-200 text-slate-600"
                      }`}
                    >
                      I&apos;ll execute manually
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-2">
                    Manual: you&apos;ll get the blinking banner and can tap <strong>Execute trade</strong> when ready.
                  </p>
                </div>
              )}
            </section>

            {signalMode === "simple" ? (
              <section className="rounded-xl border border-slate-200 bg-slate-50/90 p-4 space-y-2">
                <p className="text-sm font-medium text-slate-800">Alert-only mode</p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  No order is sent. When price meets your trigger while this strategy is <strong>on</strong>, you&apos;ll see a
                  blinking notification at the top of Algo Trading.
                </p>
              </section>
            ) : (
            <section className="rounded-xl border-2 border-dashed border-[#00AEEF]/40 bg-gradient-to-br from-[#e8f6fc]/80 to-white p-4 space-y-3 shadow-sm">
              <h3 className="text-sm font-semibold text-[#003F5C] flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#00AEEF]/20 text-[#003F5C] text-xs font-bold">
                  2
                </span>
                Leg builder — attached trade
              </h3>
              <div className="relative z-10">
                <label className="block text-xs font-medium text-slate-600 mb-1">Instrument (search or option chain)</label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Symbol or strike search below"
                    value={tradeSymbol}
                    onChange={(e) => setTradeSymbol(e.target.value)}
                    onBlur={() => setTimeout(() => setTradeSearchResults([]), 200)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-sm"
                  />
                  {searchingTrade && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">Searching…</span>
                  )}
                </div>
                {tradeSearchResults.length > 0 && (
                  <div
                    className={`absolute top-auto left-0 right-0 mt-1 rounded-xl border border-slate-200 bg-white shadow-lg max-h-36 overflow-y-auto ${DROPDOWN_Z}`}
                  >
                    {tradeSearchResults.map((r) => {
                      const key = r.key || `${r.exchange}:${r.tradingsymbol}`;
                      const label = isOptionSymbol(key) ? formatOptionSymbol(key) : `${r.exchange}:${r.tradingsymbol}`;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => selectTradeSymbol(key)}
                          className="block w-full text-left px-3 py-2.5 hover:bg-slate-50 text-sm text-slate-700 border-b border-slate-50 last:border-0"
                        >
                          {label} {r.name && !isOptionSymbol(key) ? <span className="text-slate-400">— {r.name}</span> : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-dashed border-[#00AEEF]/30 bg-white/90 p-3">
                <p className="text-xs font-semibold text-[#003F5C] mb-2">Option chain (by strike)</p>
                <OptionChainSearch
                  placeholder="e.g. 23500, 61700…"
                  onSelect={(key, ltp) => selectTradeSymbol(key, ltp)}
                  dropdownZClass="z-[200]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">CE / PE</label>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setOptionType("CE")}
                      className={`flex-1 py-2 rounded-lg text-xs font-semibold ${
                        optionType === "CE" ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      CE
                    </button>
                    <button
                      type="button"
                      onClick={() => setOptionType("PE")}
                      className={`flex-1 py-2 rounded-lg text-xs font-semibold ${
                        optionType === "PE" ? "bg-red-500 text-white" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      PE
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                   <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Qty</label>
                    <input
                      type="number"
                      min={1}
                      value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className="w-full px-2 py-2 rounded-lg border border-slate-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Product</label>
                    <select
                      value={product}
                      onChange={(e) => setProduct(e.target.value as "MIS" | "CNC")}
                      className="w-full px-2 py-2 rounded-lg border border-slate-200 text-sm"
                    >
                      <option value="MIS">MIS</option>
                      <option value="CNC">CNC</option>
                    </select>
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <select
                  value={action}
                  onChange={(e) => setAction(e.target.value as "BUY" | "SELL")}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                >
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
                <div className="flex flex-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setOrderType("MARKET")}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold ${
                      orderType === "MARKET" ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    Market
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrderType("LIMIT")}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold ${
                      orderType === "LIMIT" ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    Limit
                  </button>
                </div>
              </div>
              {orderType === "LIMIT" && (
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.05"
                    placeholder="Limit price"
                    value={limitPrice}
                    onChange={(e) => setLimitPrice(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                  {tradeSymbol.trim() && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const q = await getQuote(tradeSymbol.trim());
                          if (q?.last_price != null) setLimitPrice(String(q.last_price));
                        } catch {
                          /* ignore */
                        }
                      }}
                      className="shrink-0 px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      LTP
                    </button>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-slate-600">SL price</label>
                  <input
                    type="number"
                    step="0.05"
                    value={stopLoss}
                    onChange={(e) => setStopLoss(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600">Max loss ₹</label>
                  <input
                    type="number"
                    value={stopLossAmount}
                    onChange={(e) => setStopLossAmount(e.target.value)}
                    className="w-full px-2 py-2 rounded-lg border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Target profit (optional)</label>
                <input
                  type="number"
                  step="0.05"
                  value={targetProfit}
                  onChange={(e) => setTargetProfit(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm max-w-xs"
                />
                <p className="text-[10px] text-slate-400 mt-1">Expiry set at top of form (Weekly / Monthly).</p>
              </div>
            </section>
            )}

            {message && (
              <p
                className={`text-sm px-1 ${
                  message.includes("created") || message.includes("saved") ? "text-emerald-600" : "text-red-600"
                }`}
              >
                {message}
              </p>
            )}
            <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                className="text-left text-sm font-medium text-[#003F5C] underline-offset-2 hover:underline"
                onClick={() => setMessage("Advanced builder: use chart lines + option chain together.")}
              >
                View advanced strategy creation
              </button>
              <button
                type="button"
                onClick={handleCreate}
                disabled={creating}
                className="w-full sm:w-auto sm:min-w-[200px] py-3.5 px-8 rounded-xl font-bold bg-[#003F5C] text-white shadow-lg shadow-[#003F5C]/25 hover:bg-[#005a82] disabled:opacity-50 transition-colors"
              >
                {creating ? "Saving…" : "Save and Continue"}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">Indicator-based automation is in beta.</p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Indicator</label>
              <select
                value={scriptIndicator}
                onChange={(e) => setScriptIndicator(e.target.value as (typeof INDICATORS)[number])}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
              >
                {INDICATORS.map((ind) => (
                  <option key={ind} value={ind}>
                    {ind}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setScriptCondition("above")}
                className={`flex-1 py-2 rounded-xl text-sm ${
                  scriptCondition === "above" ? "bg-emerald-500 text-white" : "bg-slate-100"
                }`}
              >
                Above
              </button>
              <button
                type="button"
                onClick={() => setScriptCondition("below")}
                className={`flex-1 py-2 rounded-xl text-sm ${
                  scriptCondition === "below" ? "bg-red-500 text-white" : "bg-slate-100"
                }`}
              >
                Below
              </button>
            </div>
            <input
              type="number"
              placeholder="Value"
              value={scriptValue}
              onChange={(e) => setScriptValue(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
            />
            <input type="text" value={scriptSymbol} readOnly className="w-full px-3 py-2 rounded-xl bg-slate-50 text-sm text-slate-600" />
            {message && <p className="text-sm text-slate-600">{message}</p>}
            <button
              type="button"
              onClick={handleCreateScriptSignal}
              className="w-full py-3 rounded-xl bg-slate-100 font-medium text-slate-700"
            >
              Save rule (preview)
            </button>
          </div>
        )}
      </Modal>

      <Modal
        open={!!viewSignal}
        onClose={() => setViewSignal(null)}
        title="Strategy details"
        wide
      >
        {viewSignal && (
          <div className="space-y-5">
            <StrategyDetailBars signal={viewSignal} />
            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleToggle(viewSignal.id, !viewSignal.enabled)}
                className={`flex-1 min-w-[120px] py-2.5 rounded-xl text-sm font-semibold ${
                  viewSignal.enabled ? "bg-emerald-500 text-white" : "bg-slate-200 text-slate-800"
                }`}
              >
                {viewSignal.enabled ? "Pause strategy" : "Resume strategy"}
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleDelete(viewSignal.id);
                  setViewSignal(null);
                }}
                className="py-2.5 px-4 rounded-xl text-sm font-semibold text-red-600 border border-red-200 hover:bg-red-50"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setViewSignal(null)}
                className="py-2.5 px-4 rounded-xl text-sm font-medium text-slate-600 border border-slate-200 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
