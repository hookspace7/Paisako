import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { usePriceStream } from "../hooks/usePriceStream";
import { resolveOptionLegs, getOptionChainTable, type OptionChainStrike, type OptionChainTableResponse } from "../api/market";
import { getMargins, type Margins } from "../api/account";
import { placeOrder } from "../api/orders";
import { pickLtpForSymbol } from "../utils/chartSymbols";
import { formatOptionSymbol } from "../utils/formatOptionSymbol";
import {
  type OptionLeg,
  type PayoffPoint,
  type PreBuiltStrategy,
  PREBUILT_STRATEGIES,
  LOT_SIZES,
  computePayoff,
  computeStats,
  generatePriceRange,
} from "../utils/payoffCalculator";

const INDICES = [
  { id: "NIFTY", label: "NIFTY 50", symbol: "NSE:NIFTY 50" },
  { id: "BANKNIFTY", label: "BANK NIFTY", symbol: "NSE:NIFTY BANK" },
  { id: "SENSEX", label: "SENSEX", symbol: "BSE:SENSEX" },
  { id: "FINNIFTY", label: "FIN NIFTY", symbol: "NSE:NIFTY FIN SERVICE" },
] as const;

type CategoryFilter = "all" | "bullish" | "bearish" | "neutral";

let _legIdCounter = 0;
function nextLegId() { return `leg-${++_legIdCounter}`; }

export default function OptionsTrader() {
  const [underlying, setUnderlying] = useState<string>("NIFTY");
  const [strategyName, setStrategyName] = useState("Untitled Strategy");
  const [legs, setLegs] = useState<OptionLeg[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [margins, setMargins] = useState<Margins | null>(null);
  const [loading, setLoading] = useState(false);
  const [executionMode, setExecutionMode] = useState<"simulate" | "live">("simulate");
  const [orderStatus, setOrderStatus] = useState<string | null>(null);
  const [showChain, setShowChain] = useState(false);
  const [chainData, setChainData] = useState<OptionChainTableResponse | null>(null);
  const [chainLoading, setChainLoading] = useState(false);
  const [chainExpiry, setChainExpiry] = useState<string | undefined>(undefined);
  const [targetPricePct, setTargetPricePct] = useState(0);

  const currentIndex = INDICES.find((i) => i.id === underlying) ?? INDICES[0];
  const wsSymbols = useMemo(() => {
    const syms: string[] = [currentIndex.symbol];
    for (const leg of legs) {
      if (leg.tradingsymbol && leg.exchange) {
        syms.push(`${leg.exchange}:${leg.tradingsymbol}`);
      }
    }
    return [...new Set(syms)];
  }, [currentIndex.symbol, legs]);

  const prices = usePriceStream(wsSymbols);
  const spotPrice = useMemo(() => pickLtpForSymbol(prices, currentIndex.symbol) ?? 0, [prices, currentIndex.symbol]);

  // Margins
  useEffect(() => {
    getMargins().then(setMargins).catch(() => {});
  }, []);

  // Payoff computation
  const priceRange = useMemo(() => spotPrice > 0 ? generatePriceRange(spotPrice, 10, 200) : [], [spotPrice]);
  const payoffData = useMemo(() => legs.length > 0 && priceRange.length > 0 ? computePayoff(legs, priceRange) : [], [legs, priceRange]);
  const stats = useMemo(() => legs.length > 0 && priceRange.length > 0 ? computeStats(legs, priceRange) : null, [legs, priceRange]);

  const targetPrice = useMemo(() => {
    if (!spotPrice) return 0;
    return Math.round(spotPrice * (1 + targetPricePct / 100));
  }, [spotPrice, targetPricePct]);

  const pnlAtTarget = useMemo(() => {
    if (!payoffData.length || !targetPrice) return 0;
    const closest = payoffData.reduce((prev, curr) =>
      Math.abs(curr.price - targetPrice) < Math.abs(prev.price - targetPrice) ? curr : prev
    );
    return closest.pnl;
  }, [payoffData, targetPrice]);

  // Apply pre-built strategy
  const applyStrategy = useCallback(async (strategy: PreBuiltStrategy) => {
    setLoading(true);
    setOrderStatus(null);
    try {
      const data = await resolveOptionLegs(
        underlying,
        strategy.legs.map((l) => ({ type: l.type, strike_offset: l.strikeOffset, quantity: l.quantity }))
      );
      const newLegs: OptionLeg[] = data.legs.map((rl) => ({
        id: nextLegId(),
        type: rl.type as "CE" | "PE",
        action: strategy.legs.find(
          (sl) => sl.type === rl.type && sl.strikeOffset === (rl.strike - data.atm_strike) / data.strike_interval
        )?.action === "SELL" ? "SELL" : "BUY",
        strike: rl.strike,
        premium: rl.ltp ?? 0,
        quantity: rl.quantity,
        lotSize: rl.lot_size,
        tradingsymbol: rl.tradingsymbol ?? undefined,
        exchange: rl.exchange ?? undefined,
        expiry: rl.expiry ?? undefined,
      }));

      // Match actions from strategy template
      let legIdx = 0;
      for (const sl of strategy.legs) {
        for (let q = 0; q < sl.quantity; q++) {
          if (legIdx < newLegs.length) {
            newLegs[legIdx].action = sl.action;
            legIdx++;
          }
        }
      }
      // Fix: strategy legs may have quantity > 1 in template, but resolve returns per-leg
      const fixedLegs: OptionLeg[] = [];
      for (let i = 0; i < strategy.legs.length; i++) {
        const sl = strategy.legs[i];
        const rl = data.legs[i];
        if (rl) {
          fixedLegs.push({
            id: nextLegId(),
            type: rl.type as "CE" | "PE",
            action: sl.action,
            strike: rl.strike,
            premium: rl.ltp ?? 0,
            quantity: sl.quantity,
            lotSize: rl.lot_size,
            tradingsymbol: rl.tradingsymbol ?? undefined,
            exchange: rl.exchange ?? undefined,
            expiry: rl.expiry ?? undefined,
          });
        }
      }

      setLegs(fixedLegs);
      setStrategyName(strategy.name);
    } catch (e: any) {
      setOrderStatus(`Failed to load strategy: ${e?.message || e}`);
    } finally {
      setLoading(false);
    }
  }, [underlying]);

  // Update leg
  const updateLeg = useCallback((id: string, updates: Partial<OptionLeg>) => {
    setLegs((prev) => prev.map((l) => l.id === id ? { ...l, ...updates } : l));
  }, []);

  // Remove leg
  const removeLeg = useCallback((id: string) => {
    setLegs((prev) => prev.filter((l) => l.id !== id));
  }, []);

  // Load option chain table
  const loadChain = useCallback(async (exp?: string) => {
    setChainLoading(true);
    try {
      const data = await getOptionChainTable(underlying, exp, 20);
      setChainData(data);
      if (!exp && data.expiry) setChainExpiry(data.expiry);
    } catch { setChainData(null); }
    finally { setChainLoading(false); }
  }, [underlying]);

  useEffect(() => {
    if (showChain) loadChain(chainExpiry);
  }, [showChain, underlying]);

  const addFromChain = useCallback((
    strike: OptionChainStrike,
    side: "CE" | "PE",
    action: "BUY" | "SELL",
  ) => {
    const key = side === "CE" ? strike.ce_key : strike.pe_key;
    const ltp = side === "CE" ? strike.ce_ltp : strike.pe_ltp;
    const ts = side === "CE" ? strike.ce_tradingsymbol : strike.pe_tradingsymbol;
    const ex = side === "CE" ? strike.ce_exchange : strike.pe_exchange;
    const lotSize = chainData?.lot_size ?? LOT_SIZES[underlying] ?? 25;

    if (!key) return;

    setLegs((prev) => [...prev, {
      id: nextLegId(),
      type: side,
      action,
      strike: strike.strike,
      premium: ltp ?? 0,
      quantity: 1,
      lotSize,
      tradingsymbol: ts ?? undefined,
      exchange: ex ?? undefined,
      expiry: chainData?.expiry ?? undefined,
    }]);
  }, [underlying, chainData]);

  // Execute orders
  const executeOrders = useCallback(async () => {
    if (executionMode === "simulate") {
      setOrderStatus("Simulation complete — review the pay-off graph for projected P&L.");
      return;
    }
    setLoading(true);
    setOrderStatus(null);
    const results: string[] = [];
    for (const leg of legs) {
      if (!leg.tradingsymbol || !leg.exchange) {
        results.push(`Skipped ${leg.type} ${leg.strike} — no instrument resolved`);
        continue;
      }
      try {
        const res = await placeOrder({
          symbol: `${leg.exchange}:${leg.tradingsymbol}`,
          transaction_type: leg.action,
          quantity: leg.quantity * leg.lotSize,
          product: "MIS",
          order_type: "MARKET",
        });
        results.push(`${leg.action} ${leg.tradingsymbol}: Order #${res.order_id}`);
      } catch (e: any) {
        results.push(`${leg.action} ${leg.tradingsymbol}: FAILED — ${e?.message || e}`);
      }
    }
    setOrderStatus(results.join("\n"));
    setLoading(false);
  }, [legs, executionMode]);

  // Filter strategies
  const filteredStrategies = useMemo(() =>
    categoryFilter === "all"
      ? PREBUILT_STRATEGIES
      : PREBUILT_STRATEGIES.filter((s) => s.category === categoryFilter),
  [categoryFilter]);

  // Total premium
  const totalPremium = useMemo(() => {
    return legs.reduce((sum, l) => {
      const dir = l.action === "BUY" ? 1 : -1;
      return sum + l.premium * dir * l.quantity * l.lotSize;
    }, 0);
  }, [legs]);

  const availableCash = margins?.equity?.available?.cash ?? 0;

  return (
    <div className="max-w-[1440px] mx-auto pb-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <input
            type="text"
            value={strategyName}
            onChange={(e) => setStrategyName(e.target.value)}
            className="text-lg font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-500 focus:outline-none px-1 py-0.5 transition-colors"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${executionMode === "live" ? "bg-red-100 text-red-700" : "bg-blue-100 text-blue-700"}`}>
            {executionMode === "live" ? (
              <><span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />Live Mode</>
            ) : (
              <><span className="w-1.5 h-1.5 rounded-full bg-blue-500" />Simulation</>
            )}
          </span>
          <button
            type="button"
            onClick={() => setExecutionMode((m) => m === "simulate" ? "live" : "simulate")}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
          >
            Switch to {executionMode === "simulate" ? "Live" : "Simulate"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* LEFT PANEL */}
        <div className="lg:col-span-3 space-y-4">
          {/* Underlying selector */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-4">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-400">Underlying</span>
              <div className="flex items-center gap-2">
                {INDICES.map((idx) => (
                  <button
                    key={idx.id}
                    type="button"
                    onClick={() => { setUnderlying(idx.id); setLegs([]); }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${underlying === idx.id ? "bg-blue-500 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 border border-slate-200"}`}
                  >
                    {idx.label}
                  </button>
                ))}
              </div>
              {spotPrice > 0 && (
                <span className="text-sm font-bold text-slate-900 tabular-nums ml-auto">
                  Spot: &#8377;{spotPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </span>
              )}
            </div>
          </div>

          {/* Option Chain Panel */}
          {showChain && (
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <h3 className="text-sm font-bold text-slate-700">Option Chain</h3>
                  {spotPrice > 0 && (
                    <span className="text-xs text-slate-500">Spot: <span className="font-bold text-slate-900 tabular-nums">₹{spotPrice.toLocaleString("en-IN")}</span></span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {chainData?.expiries && chainData.expiries.length > 0 && (
                    <select
                      value={chainExpiry ?? ""}
                      onChange={(e) => { setChainExpiry(e.target.value); loadChain(e.target.value); }}
                      className="rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-400"
                    >
                      {chainData.expiries.map((exp) => (
                        <option key={exp} value={exp}>{exp}</option>
                      ))}
                    </select>
                  )}
                  <button type="button" onClick={() => loadChain(chainExpiry)} disabled={chainLoading}
                    className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-200 disabled:opacity-50">
                    {chainLoading ? "..." : "Refresh"}
                  </button>
                  <button type="button" onClick={() => setShowChain(false)}
                    className="text-slate-400 hover:text-slate-600">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>
                </div>
              </div>
              {chainLoading ? (
                <div className="flex items-center justify-center py-8 gap-2">
                  <svg className="w-4 h-4 animate-spin text-blue-500" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                  <span className="text-xs text-slate-400">Loading option chain...</span>
                </div>
              ) : chainData?.strikes?.length ? (
                <div className="max-h-[400px] overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-50 z-10">
                      <tr className="border-b border-slate-200">
                        <th colSpan={4} className="py-2 text-center text-[10px] font-bold uppercase tracking-wide text-emerald-600 bg-emerald-50/50">CALLS</th>
                        <th className="py-2 text-center text-[10px] font-bold uppercase tracking-wide text-slate-700 bg-slate-100">Strike</th>
                        <th colSpan={4} className="py-2 text-center text-[10px] font-bold uppercase tracking-wide text-red-600 bg-red-50/50">PUTS</th>
                      </tr>
                      <tr className="border-b border-slate-200 text-[9px] font-bold uppercase tracking-wide text-slate-400">
                        <th className="py-1.5 px-1 text-right">OI (Lakh)</th>
                        <th className="py-1.5 px-1 text-right">LTP</th>
                        <th className="py-1.5 px-1 text-center" title="Sell">S</th>
                        <th className="py-1.5 px-1 text-center" title="Buy">B</th>
                        <th className="py-1.5 px-2 text-center"></th>
                        <th className="py-1.5 px-1 text-center" title="Buy">B</th>
                        <th className="py-1.5 px-1 text-center" title="Sell">S</th>
                        <th className="py-1.5 px-1 text-left">LTP</th>
                        <th className="py-1.5 px-1 text-left">OI (Lakh)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {chainData.strikes.map((s) => {
                        const ceOiLakh = s.ce_oi ? (s.ce_oi / 100000).toFixed(2) : "—";
                        const peOiLakh = s.pe_oi ? (s.pe_oi / 100000).toFixed(2) : "—";
                        const isAtm = s.is_atm;
                        const inLegs = legs.some((l) => l.strike === s.strike);

                        return (
                          <tr key={s.strike} className={`border-b border-slate-50 hover:bg-blue-50/30 transition-colors ${isAtm ? "bg-amber-50 font-bold" : ""} ${inLegs ? "ring-1 ring-inset ring-blue-300" : ""}`}>
                            <td className="py-2 px-1 text-right tabular-nums text-slate-600">{ceOiLakh}</td>
                            <td className={`py-2 px-1 text-right tabular-nums font-semibold ${s.ce_change && s.ce_change > 0 ? "text-emerald-600" : s.ce_change && s.ce_change < 0 ? "text-red-600" : "text-slate-800"}`}>
                              {s.ce_ltp != null ? s.ce_ltp.toFixed(2) : "—"}
                            </td>
                            <td className="py-2 px-0.5 text-center">
                              {s.ce_key && (
                                <button type="button" onClick={() => addFromChain(s, "CE", "SELL")}
                                  className="w-6 h-5 rounded bg-orange-100 text-orange-600 hover:bg-orange-200 text-[9px] font-bold">S</button>
                              )}
                            </td>
                            <td className="py-2 px-0.5 text-center">
                              {s.ce_key && (
                                <button type="button" onClick={() => addFromChain(s, "CE", "BUY")}
                                  className="w-6 h-5 rounded bg-blue-100 text-blue-600 hover:bg-blue-200 text-[9px] font-bold">B</button>
                              )}
                            </td>
                            <td className={`py-2 px-2 text-center font-bold tabular-nums ${isAtm ? "text-slate-900 text-sm" : "text-slate-700"}`}>
                              {s.strike.toLocaleString("en-IN")}
                            </td>
                            <td className="py-2 px-0.5 text-center">
                              {s.pe_key && (
                                <button type="button" onClick={() => addFromChain(s, "PE", "BUY")}
                                  className="w-6 h-5 rounded bg-blue-100 text-blue-600 hover:bg-blue-200 text-[9px] font-bold">B</button>
                              )}
                            </td>
                            <td className="py-2 px-0.5 text-center">
                              {s.pe_key && (
                                <button type="button" onClick={() => addFromChain(s, "PE", "SELL")}
                                  className="w-6 h-5 rounded bg-orange-100 text-orange-600 hover:bg-orange-200 text-[9px] font-bold">S</button>
                              )}
                            </td>
                            <td className={`py-2 px-1 text-left tabular-nums font-semibold ${s.pe_change && s.pe_change > 0 ? "text-emerald-600" : s.pe_change && s.pe_change < 0 ? "text-red-600" : "text-slate-800"}`}>
                              {s.pe_ltp != null ? s.pe_ltp.toFixed(2) : "—"}
                            </td>
                            <td className="py-2 px-1 text-left tabular-nums text-slate-600">{peOiLakh}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-8 text-center text-sm text-slate-400">No option chain data available</div>
              )}
            </div>
          )}

          {/* Execution Legs */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-700">Execution</h3>
              <button
                type="button"
                onClick={() => setShowChain(!showChain)}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-600 hover:bg-blue-100 transition-colors"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                {showChain ? "Hide Chain" : "Add Instruments"}
              </button>
            </div>

            {legs.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {/* Header */}
                <div className="grid grid-cols-[40px_40px_1fr_80px_90px_60px] gap-2 px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  <span></span>
                  <span>B/S</span>
                  <span>Instrument</span>
                  <span className="text-right">Qty</span>
                  <span className="text-right">LTP</span>
                  <span></span>
                </div>
                {legs.map((leg) => {
                  const liveKey = leg.exchange && leg.tradingsymbol ? `${leg.exchange}:${leg.tradingsymbol}` : "";
                  const liveLtp = liveKey ? pickLtpForSymbol(prices, liveKey) : null;
                  const displayLtp = liveLtp ?? leg.premium;
                  const label = liveKey ? formatOptionSymbol(liveKey) : `${underlying} ${leg.strike} ${leg.type}`;

                  return (
                    <div key={leg.id} className="grid grid-cols-[40px_40px_1fr_80px_90px_60px] gap-2 px-4 py-2.5 items-center hover:bg-slate-50">
                      <input
                        type="checkbox"
                        defaultChecked
                        className="w-4 h-4 rounded border-slate-300 text-blue-500 focus:ring-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => updateLeg(leg.id, { action: leg.action === "BUY" ? "SELL" : "BUY" })}
                        className={`w-8 h-6 rounded text-[10px] font-bold ${leg.action === "BUY" ? "bg-blue-500 text-white" : "bg-orange-500 text-white"}`}
                      >
                        {leg.action === "BUY" ? "B" : "S"}
                      </button>
                      <span className="text-xs font-medium text-slate-700 truncate" title={label}>{label}</span>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => updateLeg(leg.id, { quantity: Math.max(1, leg.quantity - 1) })}
                          className="w-5 h-5 rounded bg-slate-100 text-slate-500 hover:bg-slate-200 text-xs font-bold"
                        >-</button>
                        <span className="text-xs font-bold tabular-nums w-6 text-center">{leg.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateLeg(leg.id, { quantity: leg.quantity + 1 })}
                          className="w-5 h-5 rounded bg-slate-100 text-slate-500 hover:bg-slate-200 text-xs font-bold"
                        >+</button>
                      </div>
                      <span className="text-xs font-bold tabular-nums text-right text-slate-900">
                        {displayLtp > 0 ? `₹${displayLtp.toFixed(2)}` : "—"}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeLeg(leg.id)}
                        className="text-red-400 hover:text-red-600 transition-colors ml-auto"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                      </button>
                    </div>
                  );
                })}
                {/* Summary */}
                <div className="flex items-center justify-between px-4 py-3 bg-slate-50">
                  <button type="button" onClick={() => setLegs([])} className="text-xs font-bold text-blue-600 hover:text-blue-700">Clear all</button>
                  <div className="flex items-center gap-4 text-xs">
                    <span className="text-slate-500">
                      Premium: <span className="font-bold text-slate-900 tabular-nums">
                        ₹{Math.abs(legs.reduce((s, l) => s + l.premium * l.quantity * l.lotSize * (l.action === "BUY" ? 1 : -1), 0)).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </span>
                    </span>
                    <span className="text-slate-500">
                      Total Premium: <span className="font-bold text-slate-900 tabular-nums">₹{Math.abs(totalPremium).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="px-4 py-8 text-center text-sm text-slate-400">
                Select a pre-built strategy below or add instruments manually
              </div>
            )}
          </div>

          {/* Pre-built Strategies */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-700">Prebuilt Strategies</h3>
              <div className="flex items-center gap-1">
                {(["all", "bullish", "bearish", "neutral"] as CategoryFilter[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${categoryFilter === cat ? "bg-blue-500 text-white" : "text-slate-500 hover:bg-slate-100"}`}
                  >
                    {cat.charAt(0).toUpperCase() + cat.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-none">
              {filteredStrategies.map((strat) => (
                <button
                  key={strat.id}
                  type="button"
                  onClick={() => applyStrategy(strat)}
                  disabled={loading || spotPrice <= 0}
                  className="shrink-0 w-[130px] rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-blue-300 hover:shadow-md transition-all disabled:opacity-50 group"
                >
                  <div className="w-8 h-8 rounded-lg bg-slate-100 group-hover:bg-blue-50 flex items-center justify-center mb-2 transition-colors">
                    {strat.category === "bullish" ? (
                      <svg className="w-4 h-4 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>
                    ) : strat.category === "bearish" ? (
                      <svg className="w-4 h-4 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 17h8m0 0V9m0 8l-8-8-4 4-6-6" /></svg>
                    ) : (
                      <svg className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h8" /></svg>
                    )}
                  </div>
                  <p className="text-xs font-bold text-slate-800 leading-tight">{strat.name}</p>
                  <p className="text-[10px] text-slate-400 mt-1 leading-snug line-clamp-2">{strat.description}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Execute */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={executeOrders}
              disabled={loading || legs.length === 0}
              className={`inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-bold shadow-lg transition-all disabled:opacity-50 ${executionMode === "live" ? "bg-red-500 text-white hover:bg-red-600" : "bg-blue-500 text-white hover:bg-blue-600"}`}
            >
              {loading ? (
                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
              ) : executionMode === "live" ? (
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
              ) : (
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /></svg>
              )}
              {executionMode === "live" ? "Place Orders" : "Simulate"}
            </button>
            {orderStatus && (
              <p className="text-xs text-slate-600 whitespace-pre-line bg-slate-50 rounded-lg px-3 py-2 border border-slate-200 flex-1">{orderStatus}</p>
            )}
          </div>
        </div>

        {/* RIGHT PANEL — Pay-off */}
        <div className="lg:col-span-2 space-y-4">
          {/* Pay-off Graph */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-100">
              <button type="button" className="rounded-lg bg-blue-500 text-white px-3 py-1 text-xs font-bold">Pay-off Graph</button>
              <span className="text-xs text-slate-400">at expiry</span>
              {spotPrice > 0 && (
                <span className="ml-auto text-xs text-slate-500">Current: <span className="font-bold text-slate-900 tabular-nums">₹{spotPrice.toLocaleString("en-IN")}</span></span>
              )}
            </div>
            <div className="p-3">
              {payoffData.length > 0 ? (
                <PayoffChart data={payoffData} spot={spotPrice} targetPrice={targetPrice} />
              ) : (
                <div className="h-[280px] flex items-center justify-center text-sm text-slate-400">
                  Select a strategy to see pay-off curve
                </div>
              )}
            </div>
            {payoffData.length > 0 && (
              <div className="px-4 pb-3">
                <p className={`text-center text-xs font-bold ${pnlAtTarget >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                  {pnlAtTarget >= 0 ? "Projected profit" : "Projected loss"}: ₹{Math.abs(pnlAtTarget).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  {totalPremium !== 0 && ` (${((pnlAtTarget / Math.abs(totalPremium)) * 100).toFixed(1)}%)`}
                </p>
              </div>
            )}
          </div>

          {/* Target Price */}
          {legs.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-700">Target Price</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400 tabular-nums">{targetPricePct >= 0 ? "+" : ""}{targetPricePct.toFixed(1)}%</span>
                  <span className="text-xs text-slate-400">→</span>
                  <span className="text-sm font-bold text-slate-900 tabular-nums">₹{targetPrice.toLocaleString("en-IN")}</span>
                  <button type="button" onClick={() => setTargetPricePct(0)} className="text-[10px] font-bold text-blue-600 hover:text-blue-700">Reset</button>
                </div>
              </div>
              <input
                type="range"
                min={-10}
                max={10}
                step={0.1}
                value={targetPricePct}
                onChange={(e) => setTargetPricePct(parseFloat(e.target.value))}
                className="w-full accent-blue-500"
              />
              {legs[0]?.expiry && (
                <p className="text-[10px] text-slate-400 mt-2">
                  Date of Expiry: <span className="font-medium text-slate-600">{legs[0].expiry}</span>
                </p>
              )}
            </div>
          )}

          {/* Strategy Stats */}
          {stats && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Max Profit</p>
                  <p className={`text-sm font-bold mt-1 ${stats.maxProfit === null ? "text-emerald-600" : (stats.maxProfit ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                    {stats.maxProfit === null ? "Unlimited" : `₹${stats.maxProfit.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Max Loss</p>
                  <p className={`text-sm font-bold mt-1 ${stats.maxLoss === null ? "text-red-600" : (stats.maxLoss ?? 0) < 0 ? "text-red-600" : "text-emerald-600"}`}>
                    {stats.maxLoss === null ? "Unlimited" : `₹${Math.abs(stats.maxLoss).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}
                  </p>
                  {stats.maxLoss !== null && totalPremium !== 0 && (
                    <p className="text-[10px] text-red-500 font-bold">({((Math.abs(stats.maxLoss) / Math.abs(totalPremium)) * 100).toFixed(1)}%)</p>
                  )}
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Break Even</p>
                  {stats.breakEvenPoints.length > 0 ? (
                    stats.breakEvenPoints.map((be, i) => (
                      <p key={i} className="text-sm font-bold text-slate-900 mt-1 tabular-nums">₹{be.toLocaleString("en-IN")}</p>
                    ))
                  ) : (
                    <p className="text-sm text-slate-400 mt-1">—</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Fund & Margins */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-3">Fund and Margins</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-[10px] text-slate-400">*Margin Needed</p>
                <p className="text-sm font-bold text-slate-900 tabular-nums">₹{Math.abs(totalPremium).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-400">*Margin Available</p>
                <p className="text-sm font-bold text-slate-900 tabular-nums">₹{availableCash.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
              </div>
            </div>
            {totalPremium > availableCash && availableCash > 0 && (
              <p className="text-[10px] font-bold text-red-500 mt-2">Insufficient margin — need ₹{(totalPremium - availableCash).toLocaleString("en-IN", { minimumFractionDigits: 2 })} more</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ==================== Pay-off Graph (SVG) ==================== */

function PayoffChart({ data, spot, targetPrice }: { data: PayoffPoint[]; spot: number; targetPrice: number }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; price: number; pnl: number } | null>(null);

  const W = 480;
  const H = 280;
  const PAD = { top: 20, right: 30, bottom: 35, left: 60 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const minPrice = data[0]?.price ?? 0;
  const maxPrice = data[data.length - 1]?.price ?? 1;
  const pnls = data.map((d) => d.pnl);
  const minPnl = Math.min(...pnls, 0);
  const maxPnl = Math.max(...pnls, 0);
  const pnlRange = maxPnl - minPnl || 1;

  const xScale = (price: number) => PAD.left + ((price - minPrice) / (maxPrice - minPrice)) * plotW;
  const yScale = (pnl: number) => PAD.top + plotH - ((pnl - minPnl) / pnlRange) * plotH;

  const zeroY = yScale(0);
  const spotX = xScale(spot);
  const targetX = xScale(targetPrice);

  // Build path
  const linePath = data.map((d, i) => `${i === 0 ? "M" : "L"}${xScale(d.price).toFixed(1)},${yScale(d.pnl).toFixed(1)}`).join(" ");

  // Green/Red fill areas
  const profitPath = data.filter((d) => d.pnl >= 0).length > 0 ? buildAreaPath(data, xScale, yScale, zeroY, true) : "";
  const lossPath = data.filter((d) => d.pnl < 0).length > 0 ? buildAreaPath(data, xScale, yScale, zeroY, false) : "";

  // Y-axis ticks
  const yTicks = generateTicks(minPnl, maxPnl, 5);
  // X-axis ticks
  const xTicks = generateTicks(minPrice, maxPrice, 6);

  const handleMouseMove = useCallback((e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const scaleW = W / rect.width;
    const chartX = (mouseX * scaleW - PAD.left) / plotW;
    const price = minPrice + chartX * (maxPrice - minPrice);
    const closest = data.reduce((prev, curr) =>
      Math.abs(curr.price - price) < Math.abs(prev.price - price) ? curr : prev
    );
    setTooltip({
      x: xScale(closest.price),
      y: yScale(closest.pnl),
      price: closest.price,
      pnl: closest.pnl,
    });
  }, [data, minPrice, maxPrice]);

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-auto"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setTooltip(null)}
    >
      {/* Grid */}
      {yTicks.map((t) => (
        <line key={`yg-${t}`} x1={PAD.left} y1={yScale(t)} x2={W - PAD.right} y2={yScale(t)} stroke="#f1f5f9" strokeWidth={1} />
      ))}

      {/* Zero line */}
      <line x1={PAD.left} y1={zeroY} x2={W - PAD.right} y2={zeroY} stroke="#94a3b8" strokeWidth={1} strokeDasharray="4,3" />

      {/* Profit/Loss fills */}
      {profitPath && <path d={profitPath} fill="#10b98120" />}
      {lossPath && <path d={lossPath} fill="#ef444420" />}

      {/* P&L line */}
      <path d={linePath} fill="none" stroke="#334155" strokeWidth={2} />

      {/* Spot price line */}
      <line x1={spotX} y1={PAD.top} x2={spotX} y2={H - PAD.bottom} stroke="#3b82f6" strokeWidth={1} strokeDasharray="3,3" />
      <text x={spotX} y={H - PAD.bottom + 12} textAnchor="middle" className="text-[9px] fill-blue-600 font-bold">Spot</text>

      {/* Target price line */}
      {targetPrice !== spot && (
        <>
          <line x1={targetX} y1={PAD.top} x2={targetX} y2={H - PAD.bottom} stroke="#f59e0b" strokeWidth={1} strokeDasharray="3,3" />
          <text x={targetX} y={H - PAD.bottom + 12} textAnchor="middle" className="text-[9px] fill-amber-600 font-bold">Target</text>
        </>
      )}

      {/* Y-axis labels */}
      {yTicks.map((t) => (
        <text key={`yl-${t}`} x={PAD.left - 5} y={yScale(t) + 3} textAnchor="end" className="text-[9px] fill-slate-400 tabular-nums">
          {formatAxisValue(t)}
        </text>
      ))}

      {/* X-axis labels */}
      {xTicks.map((t) => (
        <text key={`xl-${t}`} x={xScale(t)} y={H - PAD.bottom + 24} textAnchor="middle" className="text-[9px] fill-slate-400 tabular-nums">
          {t.toLocaleString("en-IN")}
        </text>
      ))}

      {/* Tooltip */}
      {tooltip && (
        <>
          <circle cx={tooltip.x} cy={tooltip.y} r={4} fill={tooltip.pnl >= 0 ? "#10b981" : "#ef4444"} stroke="white" strokeWidth={2} />
          <rect x={tooltip.x - 55} y={tooltip.y - 38} width={110} height={30} rx={6} fill="#1e293b" opacity={0.9} />
          <text x={tooltip.x} y={tooltip.y - 24} textAnchor="middle" className="text-[9px] fill-white font-bold">
            ₹{tooltip.price.toLocaleString("en-IN")} → {tooltip.pnl >= 0 ? "+" : ""}₹{tooltip.pnl.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
          </text>
        </>
      )}
    </svg>
  );
}

function buildAreaPath(
  data: PayoffPoint[],
  xScale: (p: number) => number,
  yScale: (p: number) => number,
  zeroY: number,
  positive: boolean,
): string {
  const pts: string[] = [];
  let inRegion = false;

  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const isInRegion = positive ? d.pnl >= 0 : d.pnl < 0;

    if (isInRegion && !inRegion) {
      const x = xScale(d.price);
      pts.push(`M${x.toFixed(1)},${zeroY.toFixed(1)}`);
      pts.push(`L${x.toFixed(1)},${yScale(d.pnl).toFixed(1)}`);
      inRegion = true;
    } else if (isInRegion && inRegion) {
      pts.push(`L${xScale(d.price).toFixed(1)},${yScale(d.pnl).toFixed(1)}`);
    } else if (!isInRegion && inRegion) {
      const x = xScale(d.price);
      pts.push(`L${x.toFixed(1)},${zeroY.toFixed(1)}`);
      inRegion = false;
    }
  }

  if (inRegion) {
    const lastX = xScale(data[data.length - 1].price);
    pts.push(`L${lastX.toFixed(1)},${zeroY.toFixed(1)}`);
  }

  return pts.join(" ") + " Z";
}

function generateTicks(min: number, max: number, count: number): number[] {
  const range = max - min;
  if (range === 0) return [min];
  const step = range / count;
  const ticks: number[] = [];
  for (let i = 0; i <= count; i++) {
    ticks.push(Math.round(min + i * step));
  }
  return ticks;
}

function formatAxisValue(v: number): string {
  if (Math.abs(v) >= 100000) return `${(v / 100000).toFixed(1)}L`;
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(1)}K`;
  return v.toLocaleString("en-IN");
}
