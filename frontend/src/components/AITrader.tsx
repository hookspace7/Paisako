import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import {
  getTradeIdeas,
  simulateTrade,
  scanBreakouts,
  adaptiveScan,
  simulateAdaptiveSignal,
  batchSimulateSignals,
  type TradeIdea,
  type TradeIdeasResponse,
  type CandleData,
  type SimulateTradeResponse,
  type BreakoutSignal,
  type BreakoutScanResponse,
  type KeyLevel,
  type AdaptiveScanResponse,
  type AdaptiveSignal,
  type AdaptiveSimResponse,
  type MarketStateInfo,
  type KillSwitchInfo,
  type RiskSnap,
  type StrategyOption,
  type BatchSimResponse,
} from "../api/ai";
import { placeOrder } from "../api/orders";
import { usePriceStream } from "../hooks/usePriceStream";
import { pickLtpForSymbol } from "../utils/chartSymbols";
import LightweightChart, { type PriceLineConfig, type IndicatorConfig } from "./LightweightChart";

type PageMode = "scanner" | "adaptive";

const INDICES = [
  { id: "nifty", label: "Nifty 50", symbol: "NSE:NIFTY", underlying: "NIFTY" },
  { id: "banknifty", label: "Bank Nifty", symbol: "NSE:NIFTYBANK", underlying: "BANKNIFTY" },
  { id: "finnifty", label: "Fin Nifty", symbol: "NSE:NIFTY FIN SERVICE", underlying: "FINNIFTY" },
  { id: "sensex", label: "Sensex", symbol: "BSE:SENSEX", underlying: "SENSEX" },
  { id: "midcap", label: "Midcap Nifty", symbol: "NSE:MIDCPNIFTY", underlying: "MIDCPNIFTY" },
] as const;

type IndexId = (typeof INDICES)[number]["id"];
type DatePreset = "today" | "yesterday" | "custom";

function toISODate(d: Date) { return d.toISOString().slice(0, 10); }
function prevBusinessDay(ref: Date): Date {
  const d = new Date(ref);
  d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d;
}

const SCAN_INTERVALS = [
  { value: 30, label: "30s" },
  { value: 60, label: "1m" },
  { value: 120, label: "2m" },
  { value: 300, label: "5m" },
] as const;

/* ---------- small UI helpers ---------- */

function ConfidenceMeter({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  const color = v >= 70 ? "bg-emerald-500" : v >= 45 ? "bg-amber-400" : "bg-red-400";
  const text = v >= 70 ? "text-emerald-700" : v >= 45 ? "text-amber-700" : "text-red-600";
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-700 ${color}`} style={{ width: `${v}%` }} />
      </div>
      <span className={`text-sm font-bold tabular-nums ${text}`}>{v}%</span>
    </div>
  );
}

function SignalBadge({ signal }: { signal: string }) {
  const cls = signal === "bullish" ? "bg-emerald-100 text-emerald-800" : signal === "bearish" ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-700";
  return <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${cls}`}>{signal}</span>;
}

function BiasChip({ bias }: { bias: string }) {
  const cfg: Record<string, { bg: string; dot: string; text: string }> = {
    bullish: { bg: "bg-emerald-50 border-emerald-200", dot: "bg-emerald-500", text: "text-emerald-800" },
    bearish: { bg: "bg-red-50 border-red-200", dot: "bg-red-500", text: "text-red-800" },
    neutral: { bg: "bg-slate-50 border-slate-200", dot: "bg-slate-400", text: "text-slate-700" },
  };
  const c = cfg[bias] || cfg.neutral;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${c.bg} ${c.text}`}>
      <span className={`w-2 h-2 rounded-full ${c.dot}`} />{bias.charAt(0).toUpperCase() + bias.slice(1)}
    </span>
  );
}

function PlanStep({ step, label, detail, color }: { step: number; label: string; detail: string; color: string }) {
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        <span className={`flex h-6 w-6 items-center justify-center rounded-full text-white text-[10px] font-bold ${color}`}>{step}</span>
        <div className="w-0.5 flex-1 mt-1 bg-slate-200" />
      </div>
      <div className="pb-4">
        <p className="text-xs font-bold text-slate-700">{label}</p>
        <p className="text-[11px] text-slate-500 mt-0.5">{detail}</p>
      </div>
    </div>
  );
}

function formatTime(ts: string): string {
  if (!ts) return "";
  if (ts.length === 5 && ts.includes(":")) return ts;
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  } catch {
    return ts.slice(11, 16) || ts;
  }
}

/* ---------- Breakout Signal Card ---------- */

const SIGNAL_TYPE_STYLES: Record<string, { icon: string; bg: string; border: string; text: string }> = {
  breakout: { icon: "^", bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-800" },
  breakdown: { icon: "v", bg: "bg-red-50", border: "border-red-200", text: "text-red-800" },
  crossover: { icon: "X", bg: "bg-blue-50", border: "border-blue-200", text: "text-blue-800" },
  vwap_reclaim: { icon: "~", bg: "bg-purple-50", border: "border-purple-200", text: "text-purple-800" },
  volume_spike: { icon: "!", bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-800" },
};

function BreakoutSignalCard({
  signal,
  isNew,
  onDrillDown,
}: {
  signal: BreakoutSignal;
  isNew?: boolean;
  onDrillDown: () => void;
}) {
  const style = SIGNAL_TYPE_STYLES[signal.signal_type] || SIGNAL_TYPE_STYLES.breakout;
  const isBullish = signal.direction === "bullish";

  return (
    <div className={`rounded-xl border ${style.border} ${style.bg} p-3.5 transition-all ${isNew ? "ring-2 ring-cyan-400 ring-offset-1 animate-pulse-once" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isBullish ? "bg-emerald-500" : "bg-red-500"} text-white text-xs font-bold`}>
            {isBullish ? (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 15l7-7 7 7" /></svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" /></svg>
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-xs font-bold uppercase ${style.text}`}>{signal.signal_type.replace("_", " ")}</span>
              {signal.strength === "strong" && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-yellow-100 text-yellow-800 px-1.5 py-0.5 text-[9px] font-bold uppercase">Strong</span>
              )}
              <span className="text-[10px] text-slate-400 font-mono">{formatTime(signal.time)}</span>
            </div>
            <p className="text-[11px] text-slate-700 mt-0.5 leading-snug">{signal.description}</p>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1.5 text-[10px] text-slate-500">
              <span>Level: <strong className="text-slate-700 tabular-nums">{signal.level.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong></span>
              <span>Close: <strong className="text-slate-700 tabular-nums">{signal.close.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong></span>
              {signal.indicators.rsi && <span>RSI: <strong className="tabular-nums">{signal.indicators.rsi}</strong></span>}
              {signal.indicators.volume_avg && (
                <span>Vol: <strong className="tabular-nums">{signal.indicators.volume.toLocaleString("en-IN")}</strong>
                  <span className="text-slate-400"> / avg {signal.indicators.volume_avg.toLocaleString("en-IN")}</span>
                </span>
              )}
            </div>
          </div>
        </div>
        <button type="button" onClick={onDrillDown}
          className="shrink-0 rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-[10px] font-bold text-slate-600 hover:bg-slate-50 hover:border-slate-300 transition-colors">
          Deep Analysis
        </button>
      </div>
    </div>
  );
}

/* ---------- Key Levels Bar ---------- */

function KeyLevelsBar({ levels }: { levels: KeyLevel[] }) {
  if (!levels.length) return null;
  const typeColor: Record<string, string> = {
    support: "text-emerald-700 bg-emerald-50 border-emerald-200",
    resistance: "text-red-700 bg-red-50 border-red-200",
    neutral: "text-slate-700 bg-slate-50 border-slate-200",
  };
  return (
    <div className="flex flex-wrap gap-2">
      {levels.map((l, i) => (
        <span key={i} className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold ${typeColor[l.type] || typeColor.neutral}`}>
          {l.name}: <strong className="tabular-nums">{l.price.toLocaleString("en-IN")}</strong>
        </span>
      ))}
    </div>
  );
}

/* ---------- Simulation Config Panel ---------- */

interface SimConfigProps {
  idea: TradeIdea;
  indexSymbol: string;
  underlying: string;
  date: string;
  onClose: () => void;
}

function SimulationPanel({ idea, indexSymbol, underlying, date, onClose }: SimConfigProps) {
  const [moneyness, setMoneyness] = useState<"ATM" | "ITM">("ATM");
  const [exitTime, setExitTime] = useState("15:00");
  const [profitTarget, setProfitTarget] = useState(50);
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<SimulateTradeResponse | null>(null);
  const [simError, setSimError] = useState("");
  const [executing, setExecuting] = useState(false);
  const [execResult, setExecResult] = useState<string | null>(null);

  const entryMid = ((idea.entry_price_range?.min ?? 0) + (idea.entry_price_range?.max ?? 0)) / 2;
  const entryTime = idea.breakout_time || idea.preferred_entry_window?.split("-")[0]?.trim() || "09:30";

  const handleSimulate = async () => {
    setSimLoading(true); setSimError(""); setSimResult(null);
    try {
      const res = await simulateTrade({
        symbol: indexSymbol, underlying, date,
        direction: idea.direction, moneyness,
        entry_time: entryTime, exit_time: exitTime,
        profit_target: profitTarget,
        stop_loss: idea.stop_loss_index_level,
        entry_level: entryMid,
      });
      setSimResult(res);
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setSimError(d || "Simulation failed");
    } finally { setSimLoading(false); }
  };

  const handleExecute = async () => {
    if (!simResult?.option_symbol) return;
    setExecuting(true);
    try {
      const sym = `${simResult.option_symbol.exchange}:${simResult.option_symbol.tradingsymbol}`;
      const res = await placeOrder({
        symbol: sym, transaction_type: "BUY",
        quantity: simResult.lot_size, product: "MIS", order_type: "MARKET",
      });
      setExecResult(res.order_id);
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setSimError(d || "Order placement failed");
    } finally { setExecuting(false); }
  };

  const outcomeColors: Record<string, { bg: string; border: string; text: string; label: string }> = {
    target_hit: { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-800", label: "Profit Target Hit" },
    sl_hit: { bg: "bg-red-50", border: "border-red-200", text: "text-red-800", label: "Stop Loss Hit" },
    time_exit: { bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-800", label: "Time Exit" },
  };

  return (
    <div className="rounded-2xl border-2 border-cyan-200 bg-cyan-50/30 p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
          <svg className="w-4 h-4 text-cyan-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          Simulate: {idea.direction}
        </h3>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg">&times;</button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500 mb-1.5">Strike Type</p>
          <div className="flex gap-1">
            {(["ATM", "ITM"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMoneyness(m)}
                className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-bold transition-colors ${moneyness === m ? "bg-cyan-500 text-white" : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                {m}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500 mb-1.5">Entry Time</p>
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-700">{entryTime}</div>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500 mb-1.5">Exit By</p>
          <input type="time" value={exitTime} onChange={(e) => setExitTime(e.target.value)} min={entryTime} max="15:30"
            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-400/50" />
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase text-slate-500 mb-1.5">Profit Target (pts)</p>
          <input type="number" value={profitTarget} onChange={(e) => setProfitTarget(Number(e.target.value))} min={1} step={5}
            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-400/50" />
        </div>
      </div>

      <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
        <span>Entry: <strong className="tabular-nums">{entryMid.toLocaleString("en-IN")}</strong></span>
        <span>SL: <strong className="text-red-600 tabular-nums">{idea.stop_loss_index_level?.toLocaleString("en-IN")}</strong></span>
        <span>Target: <strong className="text-emerald-600 tabular-nums">+{profitTarget} pts</strong></span>
        <span>Exit by: <strong>{exitTime}</strong></span>
      </div>

      <button type="button" onClick={handleSimulate} disabled={simLoading}
        className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-cyan-600 disabled:opacity-60 transition-colors">
        {simLoading ? (
          <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>Running simulation...</>
        ) : "Run Simulation"}
      </button>

      {simError && <p className="text-xs text-red-600 font-medium">{simError}</p>}

      {simResult && (
        <div className="space-y-3 pt-2 border-t border-cyan-200">
          {(() => {
            const oc = outcomeColors[simResult.outcome] || outcomeColors.time_exit;
            return (
              <div className={`rounded-xl ${oc.bg} border ${oc.border} px-4 py-3`}>
                <div className="flex items-center justify-between">
                  <p className={`text-sm font-bold ${oc.text}`}>{oc.label}</p>
                  <p className={`text-lg font-bold tabular-nums ${simResult.index_pnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                    {simResult.index_pnl >= 0 ? "+" : ""}{simResult.index_pnl} pts
                  </p>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="rounded-lg bg-white border border-slate-200 p-2.5">
              <p className="text-[9px] font-bold uppercase text-slate-400">Entry</p>
              <p className="text-xs font-bold text-slate-800 tabular-nums">{simResult.entry_level.toLocaleString("en-IN")}</p>
              <p className="text-[10px] text-slate-400">{simResult.entry_time}</p>
            </div>
            <div className="rounded-lg bg-white border border-slate-200 p-2.5">
              <p className="text-[9px] font-bold uppercase text-slate-400">Exit</p>
              <p className="text-xs font-bold text-slate-800 tabular-nums">{simResult.exit_level?.toLocaleString("en-IN")}</p>
              <p className="text-[10px] text-slate-400">{simResult.exit_time?.slice(11, 16)}</p>
            </div>
            <div className="rounded-lg bg-white border border-slate-200 p-2.5">
              <p className="text-[9px] font-bold uppercase text-slate-400">Est. Premium P&L</p>
              <p className={`text-xs font-bold tabular-nums ${simResult.estimated_premium_pnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                {simResult.estimated_premium_pnl >= 0 ? "+" : ""}{simResult.estimated_premium_pnl} pts
              </p>
              <p className="text-[10px] text-slate-400">Delta: {simResult.delta_used}</p>
            </div>
            <div className="rounded-lg bg-white border border-slate-200 p-2.5">
              <p className="text-[9px] font-bold uppercase text-slate-400">Est. P&L (1 lot)</p>
              <p className={`text-xs font-bold tabular-nums ${simResult.estimated_rupee_pnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                {simResult.estimated_rupee_pnl >= 0 ? "+" : ""}&#8377;{simResult.estimated_rupee_pnl.toLocaleString("en-IN")}
              </p>
              <p className="text-[10px] text-slate-400">Lot: {simResult.lot_size}</p>
            </div>
          </div>

          {simResult.option_symbol && (
            <div className="rounded-lg bg-indigo-50 border border-indigo-100 px-4 py-2.5 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase text-indigo-500">Option Contract</p>
                <p className="text-sm font-mono font-bold text-indigo-900">
                  {simResult.option_symbol.exchange}:{simResult.option_symbol.tradingsymbol}
                </p>
                <p className="text-[10px] text-indigo-600">
                  Strike: {simResult.option_symbol.strike.toLocaleString("en-IN")} | Expiry: {simResult.option_symbol.expiry} | {moneyness}
                </p>
              </div>
              {!execResult ? (
                <button type="button" onClick={handleExecute} disabled={executing}
                  className="shrink-0 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-white shadow hover:bg-emerald-600 disabled:opacity-60 transition-colors">
                  {executing ? (
                    <><svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>Placing...</>
                  ) : (
                    <><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>Execute on Kite</>
                  )}
                </button>
              ) : (
                <span className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-emerald-100 border border-emerald-300 px-3 py-2 text-xs font-bold text-emerald-700">
                  &#10003; Order placed: {execResult}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Trade Idea Card ---------- */

interface TradeIdeaCardProps {
  idea: TradeIdea;
  index: number;
  indexSymbol: string;
  underlying: string;
  date: string;
}

function TradeIdeaCard({ idea, index, indexSymbol, underlying, date }: TradeIdeaCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [simOpen, setSimOpen] = useState(false);

  const isBuy = idea.direction?.toUpperCase().includes("BUY");
  const isCE = idea.direction?.toUpperCase().includes("CE");
  const directionColor = isBuy ? (isCE ? "from-emerald-500 to-emerald-600" : "from-red-500 to-red-600") : "from-amber-500 to-amber-600";
  const t1 = idea.target_1_level;
  const t2 = idea.target_index_level;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm hover:shadow-md transition-shadow overflow-hidden">
      <div className={`bg-gradient-to-r ${directionColor} px-5 py-3.5 flex items-center justify-between`}>
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-white text-sm font-bold">{index + 1}</span>
          <div>
            <p className="text-white font-bold text-base">{idea.direction}</p>
            <div className="flex items-center gap-2">
              <p className="text-white/80 text-xs">{idea.strike_selection}</p>
              {idea.breakout_time && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold text-white">
                  {idea.breakout_type === "breakdown" ? "Breakdown" : "Breakout"} @ {idea.breakout_time}
                  {idea.breakout_level ? ` (${idea.breakout_level.toLocaleString("en-IN")})` : ""}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="text-right">
          {idea.risk_reward && <p className="text-white/60 text-[9px] font-bold uppercase">RR {idea.risk_reward}</p>}
          <p className="text-white text-xl font-bold tabular-nums">{idea.confidence}%</p>
        </div>
      </div>

      <div className="p-5 space-y-4">
        <p className="text-sm text-slate-700 leading-relaxed">{idea.rationale}</p>

        {idea.delta_guidance && (
          <div className="rounded-lg bg-indigo-50 border border-indigo-100 px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-500 mb-0.5">Delta & Strike Logic</p>
            <p className="text-[11px] text-indigo-800">{idea.delta_guidance}</p>
          </div>
        )}

        <div className={`grid ${t1 ? "grid-cols-4" : "grid-cols-3"} gap-2`}>
          <div className="rounded-xl bg-blue-50 border border-blue-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase tracking-wide text-blue-500">Entry</p>
            <p className="text-xs font-bold text-blue-900 mt-0.5 tabular-nums">
              {idea.entry_price_range?.min?.toLocaleString("en-IN")} – {idea.entry_price_range?.max?.toLocaleString("en-IN")}
            </p>
          </div>
          <div className="rounded-xl bg-red-50 border border-red-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase tracking-wide text-red-500">SL</p>
            <p className="text-xs font-bold text-red-900 mt-0.5 tabular-nums">{idea.stop_loss_index_level?.toLocaleString("en-IN")}</p>
          </div>
          {t1 && (
            <div className="rounded-xl bg-teal-50 border border-teal-100 p-2.5 text-center">
              <p className="text-[9px] font-bold uppercase tracking-wide text-teal-500">T1 (50%)</p>
              <p className="text-xs font-bold text-teal-900 mt-0.5 tabular-nums">{t1.toLocaleString("en-IN")}</p>
            </div>
          )}
          <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase tracking-wide text-emerald-500">{t1 ? "T2 (trail)" : "Target"}</p>
            <p className="text-xs font-bold text-emerald-900 mt-0.5 tabular-nums">{t2?.toLocaleString("en-IN")}</p>
          </div>
        </div>

        <div>
          <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-1.5">AI Confidence</p>
          <ConfidenceMeter value={idea.confidence} />
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setSimOpen(!simOpen)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${simOpen ? "bg-cyan-500 text-white" : "bg-cyan-50 border border-cyan-200 text-cyan-700 hover:bg-cyan-100"}`}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            {simOpen ? "Close Simulator" : "Simulate This Trade"}
          </button>
          <button type="button" onClick={() => setPlanOpen(!planOpen)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${planOpen ? "bg-blue-500 text-white" : "bg-blue-50 border border-blue-200 text-blue-700 hover:bg-blue-100"}`}>
            Trade Plan
          </button>
          <button type="button" onClick={() => setExpanded(!expanded)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${expanded ? "bg-slate-600 text-white" : "bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100"}`}>
            Indicators ({idea.indicators_used?.length || 0})
          </button>
        </div>

        {simOpen && <SimulationPanel idea={idea} indexSymbol={indexSymbol} underlying={underlying} date={date} onClose={() => setSimOpen(false)} />}

        {planOpen && (
          <div className="pl-1 pt-2 border-t border-slate-100">
            {idea.entry_condition && <PlanStep step={1} label="Wait for Confirmation" detail={idea.entry_condition} color="bg-blue-500" />}
            <PlanStep
              step={idea.entry_condition ? 2 : 1}
              label={`Enter ${idea.direction}`}
              detail={`Index ${idea.entry_price_range?.min?.toLocaleString("en-IN")} – ${idea.entry_price_range?.max?.toLocaleString("en-IN")}${idea.preferred_entry_window ? ` | Window: ${idea.preferred_entry_window}` : ""}`}
              color="bg-blue-500"
            />
            <PlanStep step={idea.entry_condition ? 3 : 2} label="Set Stop Loss" detail={`Index @ ${idea.stop_loss_index_level?.toLocaleString("en-IN")}`} color="bg-red-500" />
            {t1 ? (
              <>
                <PlanStep step={idea.entry_condition ? 4 : 3} label="Target-1: Book 50%" detail={`Index @ ${t1.toLocaleString("en-IN")}${idea.target_1_action ? ` — ${idea.target_1_action}` : ""}`} color="bg-emerald-500" />
                <PlanStep step={idea.entry_condition ? 5 : 4} label="Target-2: Trail remaining 50%" detail={`Index @ ${t2?.toLocaleString("en-IN")}${idea.target_2_action ? ` — ${idea.target_2_action}` : ""}`} color="bg-emerald-600" />
              </>
            ) : (
              <PlanStep step={idea.entry_condition ? 4 : 3} label="Target" detail={`Index @ ${t2?.toLocaleString("en-IN")}`} color="bg-emerald-500" />
            )}
            {idea.avoid_entry_if && (
              <div className="rounded-lg bg-red-50 border border-red-100 px-3 py-2 ml-9 mt-1">
                <p className="text-[10px] font-bold uppercase text-red-500">Cancel trade if</p>
                <p className="text-[11px] text-red-700">{idea.avoid_entry_if}</p>
              </div>
            )}
          </div>
        )}

        {expanded && idea.indicators_used && idea.indicators_used.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-slate-100">
            {idea.indicators_used.map((ind, i) => (
              <div key={i} className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="font-mono text-xs font-bold text-slate-800 shrink-0">{ind.name}</span>
                  <span className="text-xs text-slate-500 font-mono tabular-nums truncate">= {ind.current_value}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <SignalBadge signal={ind.signal} />
                  <p className="text-[11px] text-slate-600 leading-snug max-w-xs">{ind.explanation}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between pt-1 border-t border-slate-100">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{idea.time_horizon || "intraday"}</span>
          {idea.preferred_entry_window && (
            <span className="text-[10px] text-slate-400">Window: <span className="font-semibold text-slate-600">{idea.preferred_entry_window}</span></span>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Adaptive Engine UI Components ---------- */

const STATE_CONFIG: Record<string, { bg: string; border: string; text: string; dot: string; icon: string; label: string }> = {
  TRENDING: {
    bg: "bg-emerald-50", border: "border-emerald-300", text: "text-emerald-800",
    dot: "bg-emerald-500", icon: "trending_up", label: "Trending Market",
  },
  SIDEWAYS: {
    bg: "bg-amber-50", border: "border-amber-300", text: "text-amber-800",
    dot: "bg-amber-500", icon: "swap_horiz", label: "Sideways / Range-bound",
  },
  VOLATILE: {
    bg: "bg-red-50", border: "border-red-300", text: "text-red-800",
    dot: "bg-red-500", icon: "flash_on", label: "High Volatility",
  },
};

function MarketStateBanner({ state }: { state: MarketStateInfo }) {
  const cfg = STATE_CONFIG[state.state] || STATE_CONFIG.SIDEWAYS;
  return (
    <div className={`rounded-2xl border-2 ${cfg.border} ${cfg.bg} p-5 shadow-sm`}>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${cfg.dot} text-white`}>
            {state.state === "TRENDING" ? (
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>
            ) : state.state === "VOLATILE" ? (
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
            ) : (
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12M8 12h12M8 17h12" /></svg>
            )}
          </div>
          <div>
            <p className={`text-lg font-bold ${cfg.text}`}>{cfg.label}</p>
            <p className="text-xs text-slate-500">
              {state.direction ? `Direction: ${state.direction}` : "No clear direction"} — Confidence: {state.confidence}%
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-20">
            <div className="flex-1 h-2.5 rounded-full bg-slate-200 overflow-hidden">
              <div className={`h-full rounded-full transition-all duration-700 ${cfg.dot}`} style={{ width: `${state.confidence}%` }} />
            </div>
          </div>
          <span className={`text-sm font-bold tabular-nums ${cfg.text}`}>{state.confidence}%</span>
        </div>
      </div>

      {state.indicators && (
        <div className="flex flex-wrap gap-3 mt-3 pt-3 border-t border-slate-200/50">
          {state.indicators.ema_gap_pct != null && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-white/80 border border-slate-200 px-2.5 py-1 text-[10px] font-semibold text-slate-700">
              EMA Gap: <strong className="tabular-nums">{state.indicators.ema_gap_pct.toFixed(3)}%</strong>
            </span>
          )}
          {state.indicators.bb_width_pct != null && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-white/80 border border-slate-200 px-2.5 py-1 text-[10px] font-semibold text-slate-700">
              BB Width: <strong className="tabular-nums">{state.indicators.bb_width_pct.toFixed(2)}%</strong>
            </span>
          )}
          {state.indicators.atr != null && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-white/80 border border-slate-200 px-2.5 py-1 text-[10px] font-semibold text-slate-700">
              ATR: <strong className="tabular-nums">{state.indicators.atr.toFixed(1)}</strong>
            </span>
          )}
          {state.indicators.rsi != null && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-white/80 border border-slate-200 px-2.5 py-1 text-[10px] font-semibold text-slate-700">
              RSI: <strong className="tabular-nums">{state.indicators.rsi.toFixed(1)}</strong>
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-lg bg-white/80 border border-slate-200 px-2.5 py-1 text-[10px] font-semibold text-slate-700">
            Crossovers: <strong className="tabular-nums">{state.indicators.crossover_count}</strong>
          </span>
        </div>
      )}

      {state.reasons && state.reasons.length > 0 && (
        <div className="mt-3 space-y-1">
          {state.reasons.slice(0, 4).map((r, i) => (
            <p key={i} className="text-[11px] text-slate-600 flex items-start gap-1.5">
              <span className={`mt-0.5 w-1.5 h-1.5 rounded-full shrink-0 ${cfg.dot}`} />
              {r}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function KillSwitchBar({ ks }: { ks: KillSwitchInfo }) {
  if (!ks.active) return null;
  return (
    <div className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 flex items-center gap-3 shadow-sm">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-500 text-white shrink-0">
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" /></svg>
      </div>
      <div>
        <p className="text-sm font-bold text-red-800">Kill Switch Active</p>
        <p className="text-xs text-red-600">{ks.reason || "Trading paused"} — {ks.consecutive_losses} consecutive losses</p>
      </div>
    </div>
  );
}

function StrategyCards({ strategies }: { strategies: StrategyOption[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {strategies.map((s) => (
        <div key={s.id} className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2">
          <p className="text-xs font-bold text-blue-800">{s.name}</p>
          <p className="text-[10px] text-blue-600 mt-0.5">{s.description}</p>
        </div>
      ))}
    </div>
  );
}

function StatusBadge({ signal, date }: { signal: AdaptiveSignal; date: string }) {
  const resolved = (() => {
    if (signal.status) return signal.status;
    const today = new Date().toISOString().slice(0, 10);
    if (date && date < today) return "expired";
    const t = signal.time;
    if (!t) return "active";
    try {
      const d = new Date(t);
      const expiry = new Date(d.getTime() + 60 * 60 * 1000);
      return new Date() < expiry ? "active" : "expired";
    } catch {
      return "active";
    }
  })();
  return (
    <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase ${
      resolved === "active" ? "bg-emerald-500/20 text-emerald-700 border-emerald-300" : "bg-slate-200/80 text-slate-500 border-slate-300"
    }`}>
      {resolved === "active" ? "Active" : "Expired"}
    </span>
  );
}

function ScoreRing({ score, size = 48 }: { score: number; size?: number }) {
  const radius = (size - 6) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (score / 100) * circumference;
  const color = score >= 75 ? "#10b981" : score >= 55 ? "#f59e0b" : "#ef4444";
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg className="transform -rotate-90" width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={radius} strokeWidth={3} stroke="#e2e8f0" fill="none" />
        <circle cx={size / 2} cy={size / 2} r={radius} strokeWidth={3} stroke={color} fill="none"
          strokeDasharray={circumference} strokeDashoffset={offset} strokeLinecap="round"
          className="transition-all duration-700" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xs font-bold tabular-nums" style={{ color }}>
        {score}
      </span>
    </div>
  );
}

function AdaptiveSignalCard({
  signal,
  indexSymbol,
  date,
}: {
  signal: AdaptiveSignal;
  indexSymbol: string;
  date: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<AdaptiveSimResponse | null>(null);
  const [simError, setSimError] = useState("");
  const [simDuration, setSimDuration] = useState(60);

  const isCall = signal.type === "CALL";
  const gradientClass = isCall ? "from-emerald-500 to-emerald-600" : "from-red-500 to-red-600";
  const confColor = signal.confidence === "HIGH" ? "text-emerald-600 bg-emerald-50 border-emerald-200"
    : signal.confidence === "MEDIUM" ? "text-amber-600 bg-amber-50 border-amber-200"
    : "text-red-600 bg-red-50 border-red-200";

  const opt = signal.option;

  const sigTimeStr = (() => {
    if (!signal.time) return "09:30";
    if (signal.time.length === 5 && signal.time.includes(":")) return signal.time;
    try {
      const d = new Date(signal.time);
      return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
    } catch {
      return signal.time.slice(11, 16) || "09:30";
    }
  })();

  const handleSimulate = async () => {
    setSimLoading(true); setSimError(""); setSimResult(null);
    try {
      const res = await simulateAdaptiveSignal({
        symbol: indexSymbol,
        date,
        signal_time: sigTimeStr,
        direction: signal.type,
        entry: signal.entry,
        stop_loss: signal.stop_loss,
        target_1: signal.target_1,
        target_2: signal.target_2,
        duration_minutes: simDuration,
      });
      setSimResult(res);
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setSimError(d || "Simulation failed");
    } finally { setSimLoading(false); }
  };

  const outcomeStyles: Record<string, { bg: string; border: string; text: string; label: string }> = {
    target_hit: { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-800", label: "Target Hit" },
    sl_hit: { bg: "bg-red-50", border: "border-red-200", text: "text-red-800", label: "Stop Loss Hit" },
    t1_partial_sl: { bg: "bg-amber-50", border: "border-amber-200", text: "text-amber-800", label: "T1 Booked, Trailed SL" },
    time_exit: { bg: "bg-blue-50", border: "border-blue-200", text: "text-blue-800", label: "Time Exit" },
  };

  const isExpired = (() => {
    if (signal.status) return signal.status === "expired";
    if (date && date < new Date().toISOString().slice(0, 10)) return true;
    try {
      const d = new Date(signal.time || 0);
      return new Date() >= new Date(d.getTime() + 60 * 60 * 1000);
    } catch { return false; }
  })();

  return (
    <div className={`rounded-2xl border bg-white shadow-sm overflow-hidden transition-opacity ${
      isExpired ? "border-slate-200/70 opacity-90" : "border-slate-200"
    }`}>
      <div className={`bg-gradient-to-r ${gradientClass} px-5 py-3.5 flex items-center justify-between`}>
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20">
            {isCall ? (
              <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 15l7-7 7 7" /></svg>
            ) : (
              <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" /></svg>
            )}
          </div>
          <div>
            <p className="text-white font-bold text-lg">{signal.type}</p>
            <div className="flex items-center gap-1.5">
              <p className="text-white/70 text-xs">{signal.strategy_name}</p>
              {signal.is_recommended === false && (
                <span className="rounded bg-white/20 px-1.5 py-0.5 text-[8px] font-bold text-white/60 uppercase">Off-state</span>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge signal={signal} date={date} />
          <ScoreRing score={signal.score} />
          <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase ${confColor}`}>
            {signal.confidence}
          </span>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {/* Option instrument badge */}
        {opt && (
          <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase text-indigo-500">Suggested Instrument</p>
                <p className="text-sm font-mono font-bold text-indigo-900">
                  {opt.exchange}:{opt.tradingsymbol}
                </p>
                <p className="text-[10px] text-indigo-600 mt-0.5">
                  Strike: {opt.strike.toLocaleString("en-IN")} | {opt.option_type} | Expiry: {opt.expiry} | Lot: {opt.lot_size}
                </p>
              </div>
              {opt.ltp != null && (
                <div className="text-right">
                  <p className="text-[9px] font-bold uppercase text-indigo-400">Premium</p>
                  <p className="text-lg font-bold text-indigo-900 tabular-nums">&#8377;{opt.ltp.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
                </div>
              )}
            </div>
          </div>
        )}

        <p className="text-sm text-slate-700 leading-relaxed">{signal.reason}</p>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div className="rounded-xl bg-blue-50 border border-blue-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase text-blue-500">Entry</p>
            <p className="text-xs font-bold text-blue-900 mt-0.5 tabular-nums">{signal.entry.toLocaleString("en-IN")}</p>
          </div>
          <div className="rounded-xl bg-red-50 border border-red-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase text-red-500">SL</p>
            <p className="text-xs font-bold text-red-900 mt-0.5 tabular-nums">{signal.stop_loss.toLocaleString("en-IN")}</p>
          </div>
          <div className="rounded-xl bg-teal-50 border border-teal-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase text-teal-500">T1</p>
            <p className="text-xs font-bold text-teal-900 mt-0.5 tabular-nums">{signal.target_1.toLocaleString("en-IN")}</p>
          </div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase text-emerald-500">T2</p>
            <p className="text-xs font-bold text-emerald-900 mt-0.5 tabular-nums">{signal.target_2.toLocaleString("en-IN")}</p>
          </div>
          <div className="rounded-xl bg-purple-50 border border-purple-100 p-2.5 text-center">
            <p className="text-[9px] font-bold uppercase text-purple-500">R:R</p>
            <p className="text-xs font-bold text-purple-900 mt-0.5">{signal.target_rr}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {signal.candle_pattern && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 border border-indigo-200 px-2 py-1 text-[10px] font-bold text-indigo-700">
              {signal.candle_pattern.replace("_", " ")}
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 border border-slate-200 px-2 py-1 text-[10px] font-semibold text-slate-600">
            {signal.position_advice}
          </span>
          {signal.time && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 border border-slate-200 px-2 py-1 text-[10px] font-mono text-slate-500">
              {formatTime(signal.time)}
              {!isExpired && <span className="text-slate-400">(valid 60 min)</span>}
            </span>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleSimulate} disabled={simLoading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-white hover:bg-cyan-600 disabled:opacity-60 transition-colors">
            {simLoading ? (
              <><svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>Simulating...</>
            ) : (
              <><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              Simulate {simDuration}min</>
            )}
          </button>

          <select value={simDuration} onChange={(e) => setSimDuration(Number(e.target.value))}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-400/50">
            <option value={30}>30 min</option>
            <option value={60}>1 hour</option>
            <option value={120}>2 hours</option>
            <option value={180}>3 hours</option>
          </select>

          <button type="button" onClick={() => setExpanded(!expanded)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors ${expanded ? "bg-slate-600 text-white" : "bg-slate-50 border border-slate-200 text-slate-600 hover:bg-slate-100"}`}>
            Score Breakdown
          </button>
        </div>

        {simError && <p className="text-xs text-red-600 font-medium">{simError}</p>}

        {/* Simulation result */}
        {simResult && (
          <div className="space-y-3 pt-3 border-t border-cyan-200">
            {(() => {
              const oc = outcomeStyles[simResult.outcome] || outcomeStyles.time_exit;
              return (
                <div className={`rounded-xl ${oc.bg} border ${oc.border} px-4 py-3`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className={`text-sm font-bold ${oc.text}`}>{oc.label}</p>
                      {simResult.t1_hit && <p className="text-[10px] text-slate-500 mt-0.5">T1 hit at {simResult.t1_hit_time?.slice(11, 16)}</p>}
                    </div>
                    <p className={`text-xl font-bold tabular-nums ${simResult.index_pnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                      {simResult.index_pnl >= 0 ? "+" : ""}{simResult.index_pnl} pts
                    </p>
                  </div>
                </div>
              );
            })()}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="rounded-lg bg-white border border-slate-200 p-2">
                <p className="text-[9px] font-bold uppercase text-slate-400">Entry</p>
                <p className="text-xs font-bold text-slate-800 tabular-nums">{simResult.entry.toLocaleString("en-IN")}</p>
                <p className="text-[10px] text-slate-400">{simResult.signal_time}</p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-2">
                <p className="text-[9px] font-bold uppercase text-slate-400">Exit</p>
                <p className="text-xs font-bold text-slate-800 tabular-nums">{simResult.exit_level?.toLocaleString("en-IN")}</p>
                <p className="text-[10px] text-slate-400">{simResult.exit_time?.slice(11, 16)}</p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-2">
                <p className="text-[9px] font-bold uppercase text-slate-400">Premium P&L</p>
                <p className={`text-xs font-bold tabular-nums ${simResult.premium_pnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                  {simResult.premium_pnl >= 0 ? "+" : ""}{simResult.premium_pnl} pts
                </p>
                <p className="text-[10px] text-slate-400">Delta: {simResult.delta_used}</p>
              </div>
              <div className="rounded-lg bg-white border border-slate-200 p-2">
                <p className="text-[9px] font-bold uppercase text-slate-400">Est. P&L (1 lot)</p>
                <p className={`text-xs font-bold tabular-nums ${simResult.rupee_pnl >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                  {simResult.rupee_pnl >= 0 ? "+" : ""}&#8377;{simResult.rupee_pnl.toLocaleString("en-IN")}
                </p>
                <p className="text-[10px] text-slate-400">Lot: {simResult.lot_size}</p>
              </div>
            </div>

            {simResult.option && (
              <div className="rounded-lg bg-indigo-50 border border-indigo-100 px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-indigo-500">Option Contract</p>
                <p className="text-xs font-mono font-bold text-indigo-900">{simResult.option.exchange}:{simResult.option.tradingsymbol}</p>
                <p className="text-[10px] text-indigo-600">
                  Strike: {simResult.option.strike.toLocaleString("en-IN")} | Expiry: {simResult.option.expiry}
                </p>
              </div>
            )}
          </div>
        )}

        {expanded && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
            {[
              { label: "Market State Match", value: signal.scoring_breakdown.market_state, max: 30, color: "bg-emerald-500" },
              { label: "Candle Strength", value: signal.scoring_breakdown.candle, max: 25, color: "bg-amber-500" },
              { label: "Indicator Confirmation", value: signal.scoring_breakdown.indicator, max: 25, color: "bg-blue-500" },
              { label: "Level Accuracy", value: signal.scoring_breakdown.level, max: 20, color: "bg-purple-500" },
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-3">
                <span className="text-[11px] text-slate-600 w-36 shrink-0">{item.label}</span>
                <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div className={`h-full rounded-full ${item.color} transition-all duration-700`}
                    style={{ width: `${(item.value / item.max) * 100}%` }} />
                </div>
                <span className="text-[11px] font-bold tabular-nums text-slate-700 w-12 text-right">{item.value}/{item.max}</span>
              </div>
            ))}
            <div className="flex items-center gap-3 pt-2 border-t border-slate-200">
              <span className="text-xs font-bold text-slate-800 w-36">Total Score</span>
              <div className="flex-1" />
              <span className="text-sm font-bold tabular-nums text-slate-800">{signal.score}/100</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function RiskDashboard({ risk }: { risk: RiskSnap }) {
  const pnlColor = risk.realized_pnl_today >= 0 ? "text-emerald-600" : "text-red-600";
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-3">Risk Dashboard</h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
        <div>
          <p className={`text-lg font-bold tabular-nums ${pnlColor}`}>
            {risk.realized_pnl_today >= 0 ? "+" : ""}{risk.realized_pnl_today.toLocaleString("en-IN")}
          </p>
          <p className="text-[10px] font-bold uppercase text-slate-400">Day P&L</p>
        </div>
        <div>
          <p className="text-lg font-bold text-slate-800 tabular-nums">{risk.trades_today}/{risk.max_trades_per_day}</p>
          <p className="text-[10px] font-bold uppercase text-slate-400">Trades</p>
        </div>
        <div>
          <p className="text-lg font-bold text-slate-800 tabular-nums">{risk.win_rate}%</p>
          <p className="text-[10px] font-bold uppercase text-slate-400">Win Rate</p>
        </div>
        <div>
          <p className={`text-lg font-bold tabular-nums ${risk.consecutive_losses >= 3 ? "text-red-600" : "text-slate-800"}`}>
            {risk.consecutive_losses}
          </p>
          <p className="text-[10px] font-bold uppercase text-slate-400">Consec. Losses</p>
        </div>
      </div>
    </div>
  );
}

/* ---------- Batch Simulation Results ---------- */

const SIM_DURATIONS = [
  { value: 15, label: "15 min" },
  { value: 30, label: "30 min" },
  { value: 60, label: "1 hour" },
  { value: 120, label: "2 hours" },
] as const;

function BatchSimResultPanel({ result, onClose }: { result: BatchSimResponse; onClose: () => void }) {
  const s = result.summary;
  const isProfitable = s.total_points >= 0;

  return (
    <div className="rounded-2xl border-2 border-cyan-300 bg-white shadow-lg overflow-hidden">
      {/* Header */}
      <div className={`px-5 py-4 ${isProfitable ? "bg-gradient-to-r from-emerald-500 to-emerald-600" : "bg-gradient-to-r from-red-500 to-red-600"}`}>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-white/70 text-xs font-bold uppercase tracking-wide">Batch Simulation — {result.duration_minutes} min per trade</p>
            <p className="text-white text-2xl font-bold tabular-nums mt-0.5">
              {isProfitable ? "+" : ""}{s.total_points} points
            </p>
            <p className="text-white/80 text-xs mt-0.5">
              Est. {isProfitable ? "+" : ""}&#8377;{s.est_rupee_pnl.toLocaleString("en-IN")} (1 lot × {s.lot_size})
            </p>
          </div>
          <button type="button" onClick={onClose}
            className="rounded-lg bg-white/20 hover:bg-white/30 px-3 py-1.5 text-xs font-bold text-white transition-colors">
            Close
          </button>
        </div>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-px bg-slate-200">
        {[
          { label: "Trades", value: `${result.simulated}`, color: "text-slate-800" },
          { label: "Wins", value: `${s.win_count}`, color: "text-emerald-600" },
          { label: "Losses", value: `${s.loss_count}`, color: "text-red-600" },
          { label: "Win Rate", value: `${s.win_rate}%`, color: s.win_rate >= 50 ? "text-emerald-600" : "text-red-600" },
          { label: "Win Pts", value: `+${s.win_points}`, color: "text-emerald-600" },
          { label: "Loss Pts", value: `${s.loss_points}`, color: "text-red-600" },
          { label: "Avg Win", value: `+${s.avg_win_pts}`, color: "text-emerald-600" },
          { label: "Avg Loss", value: `${s.avg_loss_pts}`, color: "text-red-600" },
        ].map((item) => (
          <div key={item.label} className="bg-white p-3 text-center">
            <p className={`text-lg font-bold tabular-nums ${item.color}`}>{item.value}</p>
            <p className="text-[9px] font-bold uppercase text-slate-400">{item.label}</p>
          </div>
        ))}
      </div>

      {/* Outcome breakdown */}
      <div className="px-5 py-3 border-t border-slate-200 bg-slate-50">
        <div className="flex flex-wrap gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[10px] font-bold text-emerald-700">
            Target Hit: {s.target_hit_count}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-[10px] font-bold text-amber-700">
            T1 Partial: {s.t1_partial_count}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-red-50 border border-red-200 px-2.5 py-1 text-[10px] font-bold text-red-700">
            SL Hit: {s.sl_hit_count}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1 text-[10px] font-bold text-blue-700">
            Time Exit: {s.time_exit_count}
          </span>
        </div>
      </div>

      {/* Per-trade table */}
      <div className="max-h-[300px] overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 sticky top-0">
            <tr className="text-[10px] font-bold uppercase text-slate-400">
              <th className="px-3 py-2 text-left">Time</th>
              <th className="px-3 py-2 text-left">Dir</th>
              <th className="px-3 py-2 text-left">Strategy</th>
              <th className="px-3 py-2 text-right">Score</th>
              <th className="px-3 py-2 text-right">Entry</th>
              <th className="px-3 py-2 text-right">Exit</th>
              <th className="px-3 py-2 text-center">Outcome</th>
              <th className="px-3 py-2 text-right">Points</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {result.trades.map((t, i) => {
              const oc: Record<string, string> = {
                target_hit: "text-emerald-600 bg-emerald-50",
                sl_hit: "text-red-600 bg-red-50",
                t1_partial_sl: "text-amber-600 bg-amber-50",
                time_exit: "text-blue-600 bg-blue-50",
              };
              const cls = oc[t.outcome] || "text-slate-600 bg-slate-50";
              return (
                <tr key={i} className={`hover:bg-slate-50 ${t.is_win ? "" : "bg-red-50/30"}`}>
                  <td className="px-3 py-2 font-mono tabular-nums">{t.signal_time}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${t.direction === "CALL" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
                      {t.direction}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-600 truncate max-w-[100px]">{t.strategy}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-bold">{t.score}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{t.entry.toLocaleString("en-IN")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{t.exit_level?.toLocaleString("en-IN") ?? "-"}</td>
                  <td className="px-3 py-2 text-center">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${cls}`}>
                      {t.outcome.replace("_", " ")}
                    </span>
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums font-bold ${t.points >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                    {t.points >= 0 ? "+" : ""}{t.points}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------- Chart indicators ---------- */

const DEFAULT_CHART_INDICATORS: IndicatorConfig[] = [
  { id: "ai-ema9", type: "ema", period: 9, color: "#f59e0b" },
  { id: "ai-ema21", type: "ema", period: 21, color: "#8b5cf6" },
  { id: "ai-vwap", type: "vwap", color: "#0891b2" },
  { id: "ai-vol", type: "volume" },
];

/* ---------- Main Component ---------- */

export default function AITrader() {
  const [pageMode, setPageMode] = useState<PageMode>("adaptive");
  const [selectedIndex, setSelectedIndex] = useState<IndexId>("nifty");
  const [datePreset, setDatePreset] = useState<DatePreset>("today");
  const [customDate, setCustomDate] = useState(toISODate(prevBusinessDay(new Date())));

  // Adaptive engine state
  const [adaptiveData, setAdaptiveData] = useState<AdaptiveScanResponse | null>(null);
  const [adaptiveLoading, setAdaptiveLoading] = useState(false);
  const [adaptiveError, setAdaptiveError] = useState("");
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const [wsMarketState, setWsMarketState] = useState<MarketStateInfo | null>(null);
  const [wsSignals, setWsSignals] = useState<AdaptiveSignal[]>([]);
  const [wsKillSwitch, setWsKillSwitch] = useState<KillSwitchInfo | null>(null);
  const [wsStrategies, setWsStrategies] = useState<StrategyOption[]>([]);

  // Batch simulation state
  const [batchDuration, setBatchDuration] = useState(60);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchSimResponse | null>(null);
  const [batchError, setBatchError] = useState("");

  // Signal agent state
  const [monitoring, setMonitoring] = useState(false);
  const [scanInterval, setScanInterval] = useState(60);
  const [scanData, setScanData] = useState<BreakoutScanResponse | null>(null);
  const [signals, setSignals] = useState<BreakoutSignal[]>([]);
  const [newSignalIds, setNewSignalIds] = useState<Set<string>>(new Set());
  const [scanCount, setScanCount] = useState(0);
  const [scanError, setScanError] = useState("");
  const [scanning, setScanning] = useState(false);
  const [lastScanTime, setLastScanTime] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevSignalKeysRef = useRef<Set<string>>(new Set());

  // Deep analysis state
  const [deepLoading, setDeepLoading] = useState(false);
  const [deepResult, setDeepResult] = useState<TradeIdeasResponse | null>(null);
  const [deepError, setDeepError] = useState("");
  const [showDeep, setShowDeep] = useState(false);

  const current = INDICES.find((i) => i.id === selectedIndex)!;
  const watchSymbols = useMemo(() => [current.symbol], [current.symbol]);
  const prices = usePriceStream(watchSymbols);
  const liveLtp = useMemo(() => pickLtpForSymbol(prices, current.symbol), [prices, current.symbol]);

  const resolvedDate = useMemo(() => {
    if (datePreset === "today") return undefined;
    if (datePreset === "yesterday") return toISODate(prevBusinessDay(new Date()));
    return customDate;
  }, [datePreset, customDate]);
  const isHistorical = datePreset !== "today";

  const runScan = useCallback(async () => {
    setScanning(true); setScanError("");
    try {
      const data = await scanBreakouts(current.symbol, current.underlying, resolvedDate);
      setScanData(data);
      setLastScanTime(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }));
      setScanCount((c) => c + 1);

      const incomingKeys = new Set(data.signals.map((s) => `${s.time}-${s.signal_type}-${s.level_name}`));
      const freshKeys = new Set<string>();
      incomingKeys.forEach((k) => {
        if (!prevSignalKeysRef.current.has(k)) freshKeys.add(k);
      });
      prevSignalKeysRef.current = incomingKeys;

      setSignals(data.signals);
      if (freshKeys.size > 0) {
        setNewSignalIds(freshKeys);
        setTimeout(() => setNewSignalIds(new Set()), 3000);
      }
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setScanError(d || "Scan failed — market may be closed");
    } finally { setScanning(false); }
  }, [current.symbol, current.underlying, resolvedDate]);

  const startMonitoring = useCallback(() => {
    setMonitoring(true);
    runScan();
    intervalRef.current = setInterval(runScan, scanInterval * 1000);
  }, [runScan, scanInterval]);

  const stopMonitoring = useCallback(() => {
    setMonitoring(false);
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, []);

  useEffect(() => {
    if (monitoring) {
      stopMonitoring();
    }
    setSignals([]);
    setScanData(null);
    setShowDeep(false);
    setDeepResult(null);
    prevSignalKeysRef.current = new Set();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, datePreset, customDate]);

  // Adaptive engine scan
  const runAdaptiveScan = useCallback(async () => {
    setAdaptiveLoading(true); setAdaptiveError(""); setBatchResult(null);
    try {
      const data = await adaptiveScan(current.symbol, resolvedDate);
      setAdaptiveData(data);
      setWsMarketState(data.market_state);
      setWsSignals(data.signals);
      setWsKillSwitch(data.kill_switch);
      setWsStrategies(data.selected_strategies);
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setAdaptiveError(d || "Adaptive scan failed — market may be closed");
    } finally { setAdaptiveLoading(false); }
  }, [current.symbol, resolvedDate]);

  const runBatchSimulate = useCallback(async () => {
    if (!wsSignals.length) return;
    setBatchLoading(true); setBatchError(""); setBatchResult(null);
    const dateForSim = resolvedDate || new Date().toISOString().slice(0, 10);
    try {
      const sigPayload = wsSignals.map((sig) => ({
        direction: sig.type,
        entry: sig.entry,
        stop_loss: sig.stop_loss,
        target_1: sig.target_1,
        target_2: sig.target_2,
        signal_time: formatTime(sig.time),
        strategy: sig.strategy_used,
        score: sig.score,
      }));
      const data = await batchSimulateSignals(
        current.symbol,
        dateForSim,
        sigPayload,
        batchDuration,
      );
      setBatchResult(data);
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setBatchError(d || "Batch simulation failed");
    } finally { setBatchLoading(false); }
  }, [wsSignals, current.symbol, resolvedDate, batchDuration]);

  // WebSocket adaptive subscribe
  const startAdaptiveWs = useCallback(() => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws/prices`;

    if (wsRef.current) {
      wsRef.current.close();
    }

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      ws.send(JSON.stringify({
        action: "adaptive_subscribe",
        symbol: current.symbol,
        interval: scanInterval,
      }));
      ws.send(JSON.stringify({
        action: "subscribe",
        symbols: [current.symbol],
      }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "adaptive_update") {
          setWsMarketState(msg.market_state);
          setWsSignals(msg.signals || []);
          setWsKillSwitch(msg.kill_switch);
          setWsStrategies(msg.selected_strategies || []);
        }
      } catch { /* ignore parse errors */ }
    };

    ws.onclose = () => { setWsConnected(false); };
    ws.onerror = () => { setWsConnected(false); };
  }, [current.symbol, scanInterval]);

  const stopAdaptiveWs = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.send(JSON.stringify({ action: "adaptive_unsubscribe" }));
      } catch { /* ignore */ }
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsConnected(false);
  }, []);

  useEffect(() => {
    return () => {
      if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
    };
  }, []);

  // Reset adaptive state on index/date change
  useEffect(() => {
    setAdaptiveData(null);
    setWsMarketState(null);
    setWsSignals([]);
    setWsKillSwitch(null);
    setWsStrategies([]);
    stopAdaptiveWs();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, datePreset, customDate]);

  const handleDeepAnalysis = useCallback(async () => {
    setDeepLoading(true); setDeepError(""); setDeepResult(null); setShowDeep(true);
    try {
      const data = await getTradeIdeas(current.symbol, current.underlying, resolvedDate);
      if (data.error) setDeepError(data.error);
      setDeepResult(data);
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setDeepError(d || "Deep analysis failed");
    } finally { setDeepLoading(false); }
  }, [current.symbol, current.underlying, resolvedDate]);

  const chartCandles = useMemo((): CandleData[] | undefined => scanData?.candles?.length ? scanData.candles : undefined, [scanData]);

  const chartPriceLines = useMemo((): PriceLineConfig[] => {
    const lines: PriceLineConfig[] = [];
    if (scanData?.levels) {
      scanData.levels.forEach((l, i) => {
        const color = l.type === "resistance" ? "#ef4444" : l.type === "support" ? "#22c55e" : "#94a3b8";
        lines.push({ id: `level-${i}`, price: l.price, label: l.name, color });
      });
    }
    return lines;
  }, [scanData]);

  const activeDate = useMemo(() => resolvedDate || new Date().toISOString().slice(0, 10), [resolvedDate]);

  const bullishSignals = useMemo(() => signals.filter((s) => s.direction === "bullish"), [signals]);
  const bearishSignals = useMemo(() => signals.filter((s) => s.direction === "bearish"), [signals]);

  const adaptiveChartCandles = useMemo((): CandleData[] | undefined =>
    adaptiveData?.candles?.length ? adaptiveData.candles : undefined,
  [adaptiveData]);

  return (
    <div className="space-y-5 pb-8 max-w-7xl mx-auto">
      {/* Header */}
      <div className="rounded-2xl bg-gradient-to-br from-[#003F5C] to-[#005a82] p-6 sm:p-8 shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 backdrop-blur">
                <svg className="w-5 h-5 text-cyan-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
              </span>
              {pageMode === "adaptive" ? "Adaptive Trading Engine" : "AI Signal Agent"}
            </h1>
            <p className="mt-2 text-sm text-white/70 max-w-lg">
              {pageMode === "adaptive"
                ? "Self-thinking system: Market State Detection \u2192 Strategy Auto-Selection \u2192 Scoring \u2192 Signal \u2192 Risk Adaptation"
                : "Interactive breakout scanner. Monitor live or scan past sessions for backtesting."
              }
            </p>
          </div>
          <div className="text-right shrink-0 space-y-1">
            {liveLtp != null && (
              <>
                <p className="text-[10px] font-bold uppercase tracking-wide text-white/50">{current.label} LTP</p>
                <p className="text-2xl font-bold text-white tabular-nums">{liveLtp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
              </>
            )}
            {(monitoring || wsConnected) && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 text-emerald-300 text-[9px] font-bold px-2.5 py-0.5 uppercase tracking-wide">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {wsConnected ? "Adaptive Live" : "Monitoring"}
              </span>
            )}
          </div>
        </div>

        {/* Mode toggle */}
        <div className="flex gap-2 mt-5">
          {(["adaptive", "scanner"] as PageMode[]).map((mode) => (
            <button key={mode} type="button" onClick={() => setPageMode(mode)}
              className={`rounded-xl px-5 py-2.5 text-sm font-bold transition-all ${pageMode === mode ? "bg-cyan-400 text-[#003F5C] shadow-md" : "bg-white/10 text-white/80 hover:bg-white/20 border border-white/10"}`}>
              {mode === "adaptive" ? "Adaptive Engine" : "Breakout Scanner"}
            </button>
          ))}
        </div>

        {/* Index selector */}
        <div className="flex flex-wrap gap-2 mt-4">
          {INDICES.map((idx) => (
            <button key={idx.id} type="button"
              onClick={() => setSelectedIndex(idx.id)}
              className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-all ${selectedIndex === idx.id ? "bg-white text-[#003F5C] shadow-md" : "bg-white/10 text-white/80 hover:bg-white/20 border border-white/10"}`}>
              {idx.label}
            </button>
          ))}
        </div>

        {/* Date selector */}
        <div className="flex flex-wrap items-center gap-3 mt-4">
          <span className="text-[10px] font-bold uppercase tracking-wide text-white/50">Session</span>
          {(["today", "yesterday", "custom"] as DatePreset[]).map((preset) => (
            <button key={preset} type="button" onClick={() => setDatePreset(preset)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${datePreset === preset ? "bg-cyan-400 text-[#003F5C]" : "bg-white/10 text-white/70 hover:bg-white/20 border border-white/10"}`}>
              {preset === "today" ? "Today (Live)" : preset === "yesterday" ? "Yesterday" : "Pick date"}
            </button>
          ))}
          {datePreset === "custom" && (
            <input type="date" value={customDate} max={toISODate(prevBusinessDay(new Date()))} onChange={(e) => setCustomDate(e.target.value)}
              className="rounded-lg border border-white/20 bg-white/10 text-white text-xs px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-cyan-400/50" />
          )}
          {isHistorical && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 text-amber-300 text-[10px] font-bold px-2.5 py-1 uppercase tracking-wide">
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              Backtest mode — {resolvedDate}
            </span>
          )}
        </div>

        {/* Controls — different per mode */}
        <div className="flex flex-wrap items-center gap-3 mt-3">
          {pageMode === "adaptive" ? (
            <>
              <button type="button" onClick={runAdaptiveScan} disabled={adaptiveLoading}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-emerald-600 disabled:opacity-60 transition-all hover:scale-[1.02]">
                {adaptiveLoading ? (
                  <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>Analyzing...</>
                ) : (
                  <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>
                  {isHistorical ? "Scan Historical" : "Scan Now"}</>
                )}
              </button>

              {!isHistorical && (
                !wsConnected ? (
                  <button type="button" onClick={() => { runAdaptiveScan(); startAdaptiveWs(); }}
                    className="inline-flex items-center gap-2 rounded-xl bg-purple-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-purple-600 transition-all hover:scale-[1.02]">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                    Start Live Engine
                  </button>
                ) : (
                  <button type="button" onClick={stopAdaptiveWs}
                    className="inline-flex items-center gap-2 rounded-xl bg-red-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-red-600 transition-all">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" /></svg>
                    Stop Engine
                  </button>
                )
              )}
            </>
          ) : (
            <>
              {!isHistorical && (
                !monitoring ? (
                  <button type="button" onClick={startMonitoring}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-emerald-600 transition-all hover:scale-[1.02]">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    Start Monitoring
                  </button>
                ) : (
                  <button type="button" onClick={stopMonitoring}
                    className="inline-flex items-center gap-2 rounded-xl bg-red-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg hover:bg-red-600 transition-all">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" /></svg>
                    Stop Monitoring
                  </button>
                )
              )}

              <button type="button" onClick={runScan} disabled={scanning}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 text-white/80 hover:bg-white/20 border border-white/10 px-4 py-2.5 text-sm font-semibold disabled:opacity-50 transition-all">
                {scanning ? (
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                )}
                {isHistorical ? "Scan Session" : "Scan Now"}
              </button>
            </>
          )}

          {/* Interval selector only for live */}
          {!isHistorical && (
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wide text-white/50">Interval</span>
              {SCAN_INTERVALS.map((si) => (
                <button key={si.value} type="button" onClick={() => setScanInterval(si.value)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${scanInterval === si.value ? "bg-cyan-400 text-[#003F5C]" : "bg-white/10 text-white/70 hover:bg-white/20 border border-white/10"}`}>
                  {si.label}
                </button>
              ))}
            </div>
          )}

          {lastScanTime && pageMode === "scanner" && (
            <span className="text-[10px] text-white/40 font-mono">
              Last scan: {lastScanTime} (#{scanCount})
            </span>
          )}
        </div>
      </div>

      {/* ====== ADAPTIVE ENGINE MODE ====== */}
      {pageMode === "adaptive" && (
        <>
          {adaptiveError && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
              <p className="text-sm text-red-700 font-medium">{adaptiveError}</p>
            </div>
          )}

          {/* Kill switch banner */}
          {wsKillSwitch && <KillSwitchBar ks={wsKillSwitch} />}

          {/* Simulate All Trades bar */}
          {wsSignals.length > 0 && (
            <div className="rounded-2xl border border-cyan-200 bg-cyan-50/50 p-4 flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 text-cyan-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
                <span className="text-sm font-bold text-cyan-800">Simulate All {wsSignals.length} Trades</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-cyan-600">Duration</span>
                {SIM_DURATIONS.map((d) => (
                  <button key={d.value} type="button" onClick={() => setBatchDuration(d.value)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${batchDuration === d.value ? "bg-cyan-500 text-white shadow" : "bg-white border border-cyan-200 text-cyan-700 hover:bg-cyan-100"}`}>
                    {d.label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={runBatchSimulate} disabled={batchLoading}
                className="inline-flex items-center gap-2 rounded-xl bg-cyan-600 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-cyan-700 disabled:opacity-60 transition-all">
                {batchLoading ? (
                  <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>Running...</>
                ) : (
                  <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>Execute Backtest</>
                )}
              </button>
              {batchError && <p className="text-xs text-red-600 font-medium">{batchError}</p>}
            </div>
          )}

          {/* Batch simulation results */}
          {batchResult && (
            <BatchSimResultPanel result={batchResult} onClose={() => setBatchResult(null)} />
          )}

          {/* Main adaptive layout */}
          {(wsMarketState || adaptiveLoading) && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Left: Chart + Market State */}
              <div className="lg:col-span-2 space-y-4">
                {/* Market State Banner */}
                {wsMarketState && <MarketStateBanner state={wsMarketState} />}

                {adaptiveLoading && !wsMarketState && (
                  <div className="flex items-center justify-center py-8">
                    <svg className="w-5 h-5 animate-spin text-cyan-500 mr-2" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                    <span className="text-sm text-slate-500">Running adaptive analysis...</span>
                  </div>
                )}

                {/* Chart */}
                {adaptiveChartCandles && adaptiveChartCandles.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                    <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
                      <h2 className="text-sm font-bold text-slate-700">{current.label} — 5min {adaptiveData?.date ? `(${adaptiveData.date})` : "Intraday"}</h2>
                      {wsConnected && (
                        <span className="flex items-center gap-1 text-[10px] text-emerald-600 font-semibold">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Live Engine
                        </span>
                      )}
                    </div>
                    <div className="px-2 py-1">
                      <LightweightChart symbol={current.symbol} height={380} interval="5minute" chartType="candlestick"
                        externalData={adaptiveChartCandles} indicators={DEFAULT_CHART_INDICATORS}
                        liveLtp={isHistorical ? null : liveLtp} theme="light" />
                    </div>
                  </div>
                )}

                {/* Selected Strategies */}
                {wsStrategies.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-3">Auto-Selected Strategies</h3>
                    <StrategyCards strategies={wsStrategies} />
                  </div>
                )}

                {/* Risk Dashboard */}
                {adaptiveData?.risk && <RiskDashboard risk={adaptiveData.risk} />}
              </div>

              {/* Right: Signals */}
              <div className="lg:col-span-1 space-y-4">
                {/* Signal count summary */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div>
                      <p className="text-xl font-bold text-slate-800">{wsSignals.length}</p>
                      <p className="text-[10px] font-bold uppercase text-slate-400">Signals</p>
                    </div>
                    <div>
                      <p className="text-xl font-bold text-emerald-600">{wsSignals.filter(s => s.type === "CALL").length}</p>
                      <p className="text-[10px] font-bold uppercase text-emerald-500">Call</p>
                    </div>
                    <div>
                      <p className="text-xl font-bold text-red-600">{wsSignals.filter(s => s.type === "PUT").length}</p>
                      <p className="text-[10px] font-bold uppercase text-red-500">Put</p>
                    </div>
                  </div>
                </div>

                {/* Adaptive signals — Active on top, latest first; 60 min validity */}
                {wsSignals.length > 0 && (() => {
                  const isActive = (s: AdaptiveSignal) => {
                    if (s.status === "active") return true;
                    if (s.status === "expired") return false;
                    try {
                      const d = new Date(s.time || 0);
                      return new Date() < new Date(d.getTime() + 60 * 60 * 1000);
                    } catch { return true; }
                  };
                  const activeCount = wsSignals.filter(isActive).length;
                  const expiredCount = wsSignals.length - activeCount;
                  return (
                    <p className="text-[10px] font-semibold text-slate-500 mb-2">
                      {activeCount > 0 && <span className="text-emerald-600">{activeCount} Active</span>}
                      {activeCount > 0 && expiredCount > 0 && " · "}
                      {expiredCount > 0 && <span className="text-slate-400">{expiredCount} Past</span>}
                    </p>
                  );
                })()}
                <div className="space-y-3 max-h-[700px] overflow-y-auto">
                  {wsSignals.length === 0 && !adaptiveLoading && (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                      <svg className="w-10 h-10 text-slate-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>
                      <p className="text-xs text-slate-400 font-medium">
                        {wsMarketState?.state === "VOLATILE"
                          ? "Volatile market — engine recommends avoiding trades"
                          : "No signals matching criteria right now"
                        }
                      </p>
                    </div>
                  )}
                  {wsSignals.map((sig, i) => (
                    <AdaptiveSignalCard key={`${sig.strategy_used}-${sig.entry}-${i}`} signal={sig}
                      indexSymbol={current.symbol} date={activeDate} />
                  ))}
                </div>

                {/* Deep analysis button */}
                <button type="button" onClick={handleDeepAnalysis} disabled={deepLoading}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 px-5 py-3 text-sm font-bold text-white shadow-lg hover:from-indigo-600 hover:to-purple-700 disabled:opacity-60 transition-all">
                  {deepLoading ? (
                    <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>AI analyzing...</>
                  ) : (
                    <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>Deep AI Analysis</>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Empty state */}
          {!wsMarketState && !adaptiveLoading && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-12 text-center">
              <svg className="w-16 h-16 text-slate-300 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
              </svg>
              <h3 className="text-lg font-bold text-slate-500 mb-1">Adaptive Engine Ready</h3>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                Click <strong>"Scan Now"</strong> for a one-time analysis, or <strong>"Start Live Engine"</strong> to receive real-time adaptive signals via WebSocket.
              </p>
              <p className="text-xs text-slate-300 mt-3 italic">
                "Trend me breakout, range me reversal, volatility me survival"
              </p>
            </div>
          )}
        </>
      )}

      {/* ====== SCANNER MODE ====== */}
      {pageMode === "scanner" && scanError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-700 font-medium">{scanError}</p>
        </div>
      )}

      {/* Main content: Chart + Signals side by side */}
      {pageMode === "scanner" && (scanData || scanning) && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Chart — takes 2 cols */}
          <div className="lg:col-span-2 space-y-4">
            {chartCandles && chartCandles.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-700">{current.label} — 5min {scanData?.date ? `(${scanData.date})` : "Intraday"}</h2>
                    {isHistorical && <span className="text-[10px] font-bold uppercase text-amber-600 bg-amber-50 px-2 py-0.5 rounded-md">Backtest</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    {scanning && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-cyan-600 font-semibold">
                        <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                        Scanning...
                      </span>
                    )}
                    {scanData?.ltp ? (
                      <span className="text-xs font-bold text-slate-800 tabular-nums">{scanData.ltp.toLocaleString("en-IN")}</span>
                    ) : null}
                  </div>
                </div>
                <div className="px-2 py-1">
                  <LightweightChart symbol={current.symbol} height={420} interval="5minute" chartType="candlestick"
                    externalData={chartCandles} priceLines={chartPriceLines} indicators={DEFAULT_CHART_INDICATORS}
                    liveLtp={isHistorical ? null : liveLtp} theme="light" />
                </div>
                <div className="flex flex-wrap gap-3 px-5 py-2 border-t border-slate-100 bg-slate-50/50">
                  <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500"><span className="w-3 h-0.5 bg-red-500 rounded" /> Resistance</span>
                  <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500"><span className="w-3 h-0.5 bg-emerald-500 rounded" /> Support</span>
                  <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500"><span className="w-3 h-0.5 bg-slate-400 rounded" /> Neutral</span>
                  <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500"><span className="w-3 h-0.5 bg-amber-500 rounded" /> EMA 9</span>
                  <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500"><span className="w-3 h-0.5 bg-purple-500 rounded" /> EMA 21</span>
                  <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500"><span className="w-3 h-0.5 bg-cyan-600 rounded" /> VWAP</span>
                </div>
              </div>
            )}

            {/* Key levels */}
            {scanData?.levels && scanData.levels.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2.5">Key Levels</h3>
                <KeyLevelsBar levels={scanData.levels} />
              </div>
            )}
          </div>

          {/* Signal Feed — right column */}
          <div className="lg:col-span-1 space-y-4">
            {/* Stats bar */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div>
                  <p className="text-xl font-bold text-slate-800">{signals.length}</p>
                  <p className="text-[10px] font-bold uppercase text-slate-400">Total</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-emerald-600">{bullishSignals.length}</p>
                  <p className="text-[10px] font-bold uppercase text-emerald-500">Bullish</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-red-600">{bearishSignals.length}</p>
                  <p className="text-[10px] font-bold uppercase text-red-500">Bearish</p>
                </div>
              </div>
            </div>

            {/* Signal list */}
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
                  <svg className="w-4 h-4 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" /></svg>
                  Signal Feed
                </h3>
                {isHistorical ? (
                  <span className="flex items-center gap-1 text-[10px] text-amber-600 font-semibold">
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    Backtest
                  </span>
                ) : monitoring ? (
                  <span className="flex items-center gap-1 text-[10px] text-emerald-600 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Live
                  </span>
                ) : null}
              </div>
              <div className="p-3 space-y-2.5 max-h-[600px] overflow-y-auto">
                {signals.length === 0 && !scanning && (
                  <div className="text-center py-8">
                    <svg className="w-10 h-10 text-slate-300 mx-auto mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>
                    <p className="text-xs text-slate-400 font-medium">No signals yet</p>
                    <p className="text-[10px] text-slate-300 mt-0.5">Click "Scan Now" or start monitoring</p>
                  </div>
                )}
                {scanning && signals.length === 0 && (
                  <div className="flex items-center justify-center py-8 gap-2">
                    <svg className="w-4 h-4 animate-spin text-cyan-500" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                    <span className="text-xs text-slate-500">Scanning for breakouts...</span>
                  </div>
                )}
                {[...signals].reverse().map((sig) => {
                  const key = `${sig.time}-${sig.signal_type}-${sig.level_name}`;
                  return (
                    <BreakoutSignalCard
                      key={key}
                      signal={sig}
                      isNew={newSignalIds.has(key)}
                      onDrillDown={handleDeepAnalysis}
                    />
                  );
                })}
              </div>
            </div>

            {/* Deep analysis button */}
            <button type="button" onClick={handleDeepAnalysis} disabled={deepLoading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-500 to-purple-600 px-5 py-3 text-sm font-bold text-white shadow-lg hover:from-indigo-600 hover:to-purple-700 disabled:opacity-60 transition-all">
              {deepLoading ? (
                <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>AI is analyzing...</>
              ) : (
                <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>Deep AI Analysis</>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Empty state when no scans yet */}
      {pageMode === "scanner" && !scanData && !scanning && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-12 text-center">
          <svg className="w-16 h-16 text-slate-300 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
          </svg>
          <h3 className="text-lg font-bold text-slate-500 mb-1">Ready to scan</h3>
          <p className="text-sm text-slate-400 max-w-md mx-auto">
            Select an index, pick a session date, and click <strong>{isHistorical ? '"Scan Session"' : '"Start Monitoring" or "Scan Now"'}</strong> to {isHistorical ? "backtest breakout signals on that day" : "begin receiving breakout signals"}.
          </p>
        </div>
      )}

      {/* Deep Analysis Results */}
      {showDeep && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <svg className="w-5 h-5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
              </svg>
              Deep AI Analysis
            </h2>
            <button type="button" onClick={() => setShowDeep(false)}
              className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 transition-colors">
              Close
            </button>
          </div>

          {deepLoading && (
            <div className="flex items-center justify-center py-8">
              <div className="flex items-center gap-3">
                <svg className="w-5 h-5 animate-spin text-indigo-500" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                <p className="text-sm text-slate-500 font-medium">Running deep analysis with AI for {current.label}...</p>
              </div>
            </div>
          )}

          {deepError && !deepLoading && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
              <p className="text-sm text-red-700 font-medium">{deepError}</p>
            </div>
          )}

          {deepResult && !deepLoading && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                  <div className="flex items-center gap-3">
                    <h3 className="text-base font-bold text-slate-800">Market Overview</h3>
                    <BiasChip bias={deepResult.market_bias} />
                  </div>
                  {deepResult.ltp != null && (
                    <p className="text-sm text-slate-500">{deepResult.symbol} @ <span className="font-bold text-slate-800 tabular-nums">{deepResult.ltp.toLocaleString("en-IN")}</span></p>
                  )}
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">{deepResult.summary}</p>
              </div>

              {deepResult.ideas && deepResult.ideas.length > 0 ? (
                <div className="space-y-4">
                  <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                    Trade Ideas ({deepResult.ideas.length})
                    <span className="text-xs font-normal text-slate-400 ml-2">Click "Simulate" to test</span>
                  </h3>
                  {deepResult.ideas.map((idea, i) => (
                    <TradeIdeaCard key={i} idea={idea} index={i}
                      indexSymbol={current.symbol} underlying={current.underlying} date={activeDate} />
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                  <p className="text-slate-500 font-medium">No high-probability setups found.</p>
                  <p className="text-xs text-slate-400 mt-1">A disciplined trader sits out bad days.</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Disclaimer */}
      {(scanData || deepResult) && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
          <p className="text-xs text-amber-800 leading-relaxed">
            <strong>Disclaimer:</strong> Signal detection uses technical indicators (EMA, VWAP, RSI, volume). These are not trading recommendations. Always manage your own risk and validate signals before acting.
          </p>
        </div>
      )}
    </div>
  );
}
