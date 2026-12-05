import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import {
  adaptiveScan,
  simulateAdaptiveSignal,
  type AdaptiveScanResponse,
  type AdaptiveSignal,
  type AdaptiveSimResponse,
  type RiskSnap,
  type KillSwitchInfo,
  type MarketStateInfo,
} from "../api/ai";
import { placeOrder } from "../api/orders";
import { usePriceStream } from "../hooks/usePriceStream";
import { pickLtpForSymbol } from "../utils/chartSymbols";
import LightweightChart, { type PriceLineConfig, type IndicatorConfig } from "./LightweightChart";
import type { SeriesMarker, Time } from "lightweight-charts";

/* ─── Constants ──────────────────────────────────────────────────────────── */

const INDICES = [
  { id: "nifty",     label: "Nifty 50",      symbol: "NSE:NIFTY",            underlying: "NIFTY" },
  { id: "banknifty", label: "Bank Nifty",     symbol: "NSE:NIFTYBANK",        underlying: "BANKNIFTY" },
  { id: "finnifty",  label: "Fin Nifty",      symbol: "NSE:NIFTY FIN SERVICE",underlying: "FINNIFTY" },
  { id: "sensex",    label: "Sensex",         symbol: "BSE:SENSEX",           underlying: "SENSEX" },
  { id: "midcap",    label: "Midcap Nifty",   symbol: "NSE:MIDCPNIFTY",       underlying: "MIDCPNIFTY" },
] as const;

type IndexId = (typeof INDICES)[number]["id"];

const CHART_INDICATORS: IndicatorConfig[] = [
  { id: "ema9",   type: "ema", period: 9,  color: "#f59e0b" },
  { id: "ema21",  type: "ema", period: 21, color: "#8b5cf6" },
  { id: "vwap",   type: "vwap",             color: "#06b6d4" },
  { id: "volume", type: "volume" },
];

/* ─── Helpers ────────────────────────────────────────────────────────────── */

function toISODate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function prevBizDay(ref: Date): Date {
  const d = new Date(ref);
  d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  return d;
}

function fmt(n: number, dec = 0) {
  return n.toLocaleString("en-IN", { maximumFractionDigits: dec, minimumFractionDigits: dec });
}

function fmtPnl(n: number) {
  const sign = n >= 0 ? "+" : "";
  return `${sign}₹${fmt(Math.abs(n))}`;
}

function fmtTime(ts: string): string {
  if (!ts) return "";
  if (ts.length === 5 && ts.includes(":")) return ts;
  try {
    return new Date(ts).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  } catch {
    return ts.slice(11, 16) || ts;
  }
}

/** Extract "HH:MM" from any date string without relying on local timezone by parsing the offset. */
function extractHHMM(dateStr: string): string {
  const s = dateStr.toString().trim();
  if (s.length === 5 && s.includes(":")) return s;
  const tIdx = s.indexOf("T");
  if (tIdx >= 0) return s.slice(tIdx + 1, tIdx + 6);
  if (s.length >= 16) return s.slice(11, 16);
  return "";
}

/** Convert signal time string to a unix timestamp (seconds) matching the candles array. */
function signalToChartTime(signalTime: string, candles: Array<{ date: string }>): number | null {
  const targetHhmm = extractHHMM(signalTime);
  if (!targetHhmm) return null;
  const match = candles.find((c) => extractHHMM(c.date) === targetHhmm);
  if (!match) return null;
  const ms = new Date(match.date).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/* ─── Small UI pieces ────────────────────────────────────────────────────── */

function MarketStateBadge({ ms }: { ms: MarketStateInfo }) {
  const cfg = {
    TRENDING: { bg: "bg-emerald-500", text: "TRENDING" },
    SIDEWAYS: { bg: "bg-amber-500",   text: "SIDEWAYS" },
    VOLATILE: { bg: "bg-red-500",     text: "VOLATILE"  },
  }[ms.state] ?? { bg: "bg-slate-500", text: ms.state };

  const dir = ms.direction === "bullish" ? "↑" : ms.direction === "bearish" ? "↓" : "";

  return (
    <div className="flex items-center gap-2">
      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold text-white ${cfg.bg}`}>
        {cfg.text} {dir}
      </span>
      <span className="text-xs text-slate-500">{Math.round(ms.confidence * 100)}% conf.</span>
    </div>
  );
}

function ScoreBar({ score }: { score: number }) {
  const pct = Math.max(0, Math.min(100, score));
  const color = pct >= 70 ? "bg-emerald-500" : pct >= 45 ? "bg-amber-400" : "bg-red-400";
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[10px] font-bold tabular-nums text-slate-600">{pct}</span>
    </div>
  );
}

function ConfBadge({ conf }: { conf: string }) {
  const cls = conf === "HIGH" ? "bg-emerald-100 text-emerald-800"
    : conf === "MEDIUM" ? "bg-amber-100 text-amber-800"
    : "bg-red-100 text-red-800";
  return <span className={`rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase ${cls}`}>{conf}</span>;
}

function SimOutcomeCard({ sim, onClose }: { sim: AdaptiveSimResponse; onClose: () => void }) {
  const isWin = sim.outcome === "target_hit" || sim.outcome === "t1_partial_sl";
  const outcomeLabel: Record<string, string> = {
    target_hit: "Target Hit",
    sl_hit: "Stop Loss Hit",
    t1_partial_sl: "T1 Partial → SL",
    time_exit: "Time Exit",
  };
  const pnlColor = sim.rupee_pnl >= 0 ? "text-emerald-600" : "text-red-500";

  return (
    <div className={`rounded-xl border-2 p-4 space-y-3 ${isWin ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
      <div className="flex items-center justify-between">
        <span className={`text-sm font-bold ${isWin ? "text-emerald-800" : "text-red-800"}`}>
          {outcomeLabel[sim.outcome] ?? sim.outcome}
        </span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
        <span className="text-slate-500">Entry</span>
        <span className="font-mono font-semibold text-slate-700">{fmt(sim.entry, 2)}</span>
        <span className="text-slate-500">Exit</span>
        <span className="font-mono font-semibold text-slate-700">{sim.exit_level != null ? fmt(sim.exit_level, 2) : "—"} {sim.exit_time ? `(${fmtTime(sim.exit_time)})` : ""}</span>
        <span className="text-slate-500">Index P&L</span>
        <span className={`font-mono font-semibold ${sim.index_pnl >= 0 ? "text-emerald-600" : "text-red-500"}`}>{sim.index_pnl >= 0 ? "+" : ""}{fmt(sim.index_pnl, 1)} pts</span>
        <span className="text-slate-500">Rupee P&L</span>
        <span className={`font-mono font-bold text-sm ${pnlColor}`}>{fmtPnl(sim.rupee_pnl)}</span>
        {sim.option && (
          <>
            <span className="text-slate-500">Option</span>
            <span className="font-mono text-[10px] text-slate-600 truncate">{sim.option.tradingsymbol}</span>
          </>
        )}
      </div>
    </div>
  );
}

/* ─── Signal Card ────────────────────────────────────────────────────────── */

interface SignalCardProps {
  signal: AdaptiveSignal;
  rank: number;
  selected: boolean;
  simResult: AdaptiveSimResponse | null;
  simLoading: boolean;
  onSelect: () => void;
  onSimulate: () => void;
  onExecute: () => void;
  onCloseSim: () => void;
}

function SignalCard({
  signal, rank, selected, simResult, simLoading,
  onSelect, onSimulate, onExecute, onCloseSim,
}: SignalCardProps) {
  const isCall = signal.type === "CALL";
  const isExpired = signal.status === "expired";

  const borderCls = selected
    ? isCall ? "border-emerald-400 ring-2 ring-emerald-200" : "border-red-400 ring-2 ring-red-200"
    : "border-slate-200 hover:border-slate-300";

  const typeBg = isCall ? "bg-emerald-500" : "bg-red-500";

  return (
    <div
      className={`rounded-xl border bg-white p-4 cursor-pointer transition-all ${borderCls} ${isExpired ? "opacity-60" : ""}`}
      onClick={onSelect}
    >
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <div className={`flex h-7 w-7 items-center justify-center rounded-lg text-white text-xs font-bold ${typeBg}`}>
            {isCall ? (
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 15l7-7 7 7" />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
              </svg>
            )}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className={`text-xs font-bold ${isCall ? "text-emerald-700" : "text-red-700"}`}>
                {signal.type}
              </span>
              <ConfBadge conf={signal.confidence} />
              {rank === 1 && !isExpired && (
                <span className="text-[9px] font-bold bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full">★ TOP</span>
              )}
              {isExpired && (
                <span className="text-[9px] font-bold bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded-full">EXPIRED</span>
              )}
            </div>
            <p className="text-[10px] text-slate-400 mt-0.5">{fmtTime(signal.time)} · {signal.strategy_name}</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[10px] text-slate-400">RR</p>
          <p className="text-xs font-bold text-slate-700">{signal.target_rr}</p>
        </div>
      </div>

      {/* Levels grid */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] mb-3">
        <span className="text-slate-500">Entry</span>
        <span className="font-mono font-semibold text-slate-800">{fmt(signal.entry, 1)}</span>
        <span className="text-slate-500">Stop Loss</span>
        <span className="font-mono font-semibold text-red-600">{fmt(signal.stop_loss, 1)}</span>
        <span className="text-slate-500">Target 1</span>
        <span className="font-mono font-semibold text-amber-600">{fmt(signal.target_1, 1)}</span>
        <span className="text-slate-500">Target 2</span>
        <span className="font-mono font-semibold text-emerald-600">{fmt(signal.target_2, 1)}</span>
      </div>

      {/* Option chip */}
      {signal.option && (
        <div className="mb-3 flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5">
          <svg className="w-3 h-3 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          <span className="text-[10px] font-mono text-slate-600 truncate">{signal.option.tradingsymbol}</span>
          {signal.option.ltp != null && (
            <span className="ml-auto text-[10px] font-semibold text-slate-700 tabular-nums">₹{fmt(signal.option.ltp, 1)}</span>
          )}
        </div>
      )}

      {/* Score */}
      <ScoreBar score={signal.score} />

      {/* Reason */}
      <p className="text-[10px] text-slate-500 mt-2 leading-snug line-clamp-2">{signal.reason}</p>

      {/* Simulation result */}
      {simResult && (
        <div className="mt-3">
          <SimOutcomeCard sim={simResult} onClose={onCloseSim} />
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-2 mt-3" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          disabled={simLoading}
          onClick={onSimulate}
          className="flex-1 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 transition-colors"
        >
          {simLoading ? (
            <span className="flex items-center justify-center gap-1.5">
              <span className="w-3 h-3 border border-slate-400 border-t-transparent rounded-full animate-spin" />
              Simulating…
            </span>
          ) : "Simulate"}
        </button>
        <button
          type="button"
          disabled={!signal.option || isExpired}
          onClick={onExecute}
          className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold text-white transition-colors disabled:opacity-40
            ${isCall ? "bg-emerald-500 hover:bg-emerald-600" : "bg-red-500 hover:bg-red-600"}`}
        >
          Execute ▶
        </button>
      </div>
    </div>
  );
}

/* ─── Risk Guard ─────────────────────────────────────────────────────────── */

function RiskGuard({ risk, ks }: { risk: RiskSnap; ks: KillSwitchInfo }) {
  const pnlColor = risk.realized_pnl_today >= 0 ? "text-emerald-600" : "text-red-500";

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-slate-700">Risk Guard</span>
        <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold ${ks.active ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${ks.active ? "bg-red-500" : "bg-emerald-500"}`} />
          {ks.active ? "KILL SWITCH ON" : "Active"}
        </span>
      </div>

      {ks.active && ks.reason && (
        <p className="text-[10px] text-red-600 bg-red-50 rounded-lg px-2.5 py-1.5">{ks.reason}</p>
      )}

      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
        <span className="text-slate-500">Today P&L</span>
        <span className={`font-bold tabular-nums ${pnlColor}`}>{fmtPnl(risk.realized_pnl_today)}</span>
        <span className="text-slate-500">Trades</span>
        <span className="font-semibold text-slate-700">{risk.trades_today} / {risk.max_trades_per_day}</span>
        <span className="text-slate-500">Consec. Losses</span>
        <span className={`font-semibold ${risk.consecutive_losses >= 3 ? "text-red-500" : "text-slate-700"}`}>{risk.consecutive_losses}</span>
        <span className="text-slate-500">Win Rate</span>
        <span className="font-semibold text-slate-700">{risk.total_trades_completed > 0 ? `${Math.round(risk.win_rate * 100)}%` : "—"}</span>
        <span className="text-slate-500">Risk Profile</span>
        <span className="font-semibold text-slate-700 uppercase">{risk.profile}</span>
      </div>
    </div>
  );
}

/* ─── Confirm Execute Modal ──────────────────────────────────────────────── */

function ConfirmModal({
  signal,
  onConfirm,
  onCancel,
  loading,
}: {
  signal: AdaptiveSignal;
  onConfirm: () => void;
  onCancel: () => void;
  loading: boolean;
}) {
  const isCall = signal.type === "CALL";
  const opt = signal.option!;
  const lotSize = opt.lot_size ?? 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm mx-4 overflow-hidden">
        <div className={`px-5 py-4 ${isCall ? "bg-emerald-500" : "bg-red-500"}`}>
          <h3 className="text-sm font-bold text-white">Confirm Trade Execution</h3>
          <p className="text-[11px] text-white/80 mt-0.5">This will place a live market order</p>
        </div>
        <div className="p-5 space-y-3">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-[12px]">
            <div className="flex justify-between">
              <span className="text-slate-500">Symbol</span>
              <span className="font-mono font-bold text-slate-800">{opt.tradingsymbol}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Exchange</span>
              <span className="font-semibold text-slate-700">{opt.exchange}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Action</span>
              <span className="font-bold text-blue-600">BUY (Market)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Quantity</span>
              <span className="font-bold text-slate-800">{lotSize} (1 lot)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Product</span>
              <span className="font-semibold text-slate-700">MIS (Intraday)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Stop Loss</span>
              <span className="font-semibold text-red-600">{fmt(signal.stop_loss, 1)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Target 1</span>
              <span className="font-semibold text-emerald-600">{fmt(signal.target_1, 1)}</span>
            </div>
          </div>
          <p className="text-[10px] text-slate-400 text-center">
            You are solely responsible for verifying market conditions before executing.
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={loading}
              className={`flex-1 rounded-xl py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-50
                ${isCall ? "bg-emerald-500 hover:bg-emerald-600" : "bg-red-500 hover:bg-red-600"}`}
            >
              {loading ? "Placing…" : "Confirm & Execute"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Main Component ─────────────────────────────────────────────────────── */

export default function SmartTrade() {
  const today = toISODate(new Date());
  const yesterday = toISODate(prevBizDay(new Date()));

  const [indexId, setIndexId] = useState<IndexId>("nifty");
  const [date, setDate] = useState(today);
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<AdaptiveScanResponse | null>(null);
  const [scanError, setScanError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [refreshSecs, setRefreshSecs] = useState(60);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  // Per-signal simulation state
  const [simLoadingIdx, setSimLoadingIdx] = useState<number | null>(null);
  const [simResults, setSimResults] = useState<Record<number, AdaptiveSimResponse>>({});

  // Execute
  const [confirmSignal, setConfirmSignal] = useState<AdaptiveSignal | null>(null);
  const [executing, setExecuting] = useState(false);
  const [execToast, setExecToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const activeIndex = INDICES.find((i) => i.id === indexId)!;
  const priceStream = usePriceStream([activeIndex.symbol]);
  const liveLtp = pickLtpForSymbol(priceStream, activeIndex.symbol) ?? null;

  /* ── Scan ─────────────────────────────────────────────────────────────── */

  const handleScan = useCallback(async () => {
    setScanning(true);
    setScanError("");
    setSimResults({});
    setSelectedIdx(null);
    try {
      const res = await adaptiveScan(activeIndex.symbol, date === today ? undefined : date);
      setScanResult(res);
      if (res.signals.length > 0) setSelectedIdx(0);
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setScanError(typeof d === "string" ? d : "Scan failed. Ensure backend is running.");
    } finally {
      setScanning(false);
    }
  }, [activeIndex.symbol, date, today]);

  // Auto-refresh
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (!autoRefresh) {
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }
    timerRef.current = setInterval(() => {
      if (!scanning) handleScan();
    }, refreshSecs * 1000);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [autoRefresh, refreshSecs, scanning, handleScan]);

  /* ── Chart data ───────────────────────────────────────────────────────── */

  const externalCandles = scanResult?.candles;

  const selectedSignal = scanResult && selectedIdx != null ? scanResult.signals[selectedIdx] : null;

  const priceLines = useMemo<PriceLineConfig[]>(() => {
    if (!selectedSignal) return [];
    return [
      { id: "entry", price: selectedSignal.entry,     label: "Entry",  color: "#3b82f6" },
      { id: "sl",    price: selectedSignal.stop_loss,  label: "SL",     color: "#ef4444" },
      { id: "t1",    price: selectedSignal.target_1,   label: "T1",     color: "#f59e0b" },
      { id: "t2",    price: selectedSignal.target_2,   label: "T2",     color: "#22c55e" },
    ];
  }, [selectedSignal]);

  const markers = useMemo<SeriesMarker<Time>[]>(() => {
    if (!scanResult?.candles?.length) return [];
    const out: SeriesMarker<Time>[] = [];
    for (const sig of scanResult.signals) {
      const t = signalToChartTime(sig.time, scanResult.candles);
      if (t == null) continue;
      const isCall = sig.type === "CALL";
      out.push({
        time:     t as Time,
        position: isCall ? "belowBar" : "aboveBar",
        shape:    isCall ? "arrowUp"  : "arrowDown",
        color:    isCall ? "#22c55e" : "#ef4444",
        text:     `${sig.type} ${Math.round(sig.score)}`,
        size: 1,
      });
    }
    return out;
  }, [scanResult]);

  /* ── Simulate ─────────────────────────────────────────────────────────── */

  const handleSimulate = async (idx: number) => {
    if (!scanResult) return;
    const sig = scanResult.signals[idx];
    setSimLoadingIdx(idx);
    try {
      const res = await simulateAdaptiveSignal({
        symbol: activeIndex.symbol,
        date: scanResult.date,
        signal_time: sig.time,
        direction: sig.type === "CALL" ? "bullish" : "bearish",
        entry: sig.entry,
        stop_loss: sig.stop_loss,
        target_1: sig.target_1,
        target_2: sig.target_2,
        duration_minutes: 60,
      });
      setSimResults((prev) => ({ ...prev, [idx]: res }));
    } catch {
      // Silently fail — user can retry
    } finally {
      setSimLoadingIdx(null);
    }
  };

  /* ── Execute ──────────────────────────────────────────────────────────── */

  const handleConfirmExecute = async () => {
    if (!confirmSignal?.option) return;
    setExecuting(true);
    try {
      const { exchange, tradingsymbol, lot_size } = confirmSignal.option;
      const res = await placeOrder({
        symbol: `${exchange}:${tradingsymbol}`,
        transaction_type: "BUY",
        quantity: lot_size,
        product: "MIS",
        order_type: "MARKET",
      });
      setExecToast({ ok: true, msg: `Order placed! ID: ${res.order_id}` });
    } catch (err: unknown) {
      const d = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setExecToast({ ok: false, msg: typeof d === "string" ? d : "Order failed" });
    } finally {
      setExecuting(false);
      setConfirmSignal(null);
    }
  };

  // Auto-dismiss toast
  useEffect(() => {
    if (!execToast) return;
    const t = setTimeout(() => setExecToast(null), 5000);
    return () => clearTimeout(t);
  }, [execToast]);

  /* ── Render ───────────────────────────────────────────────────────────── */

  const signals = scanResult?.signals ?? [];
  const isLive = !scanResult?.is_historical;

  return (
    <div className="space-y-4">
      {/* ── Header controls ── */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center">
            <svg className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <h1 className="text-base font-bold text-slate-800">Smart Trade</h1>
        </div>

        {/* Index selector */}
        <select
          value={indexId}
          onChange={(e) => setIndexId(e.target.value as IndexId)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-400"
        >
          {INDICES.map((i) => (
            <option key={i.id} value={i.id}>{i.label}</option>
          ))}
        </select>

        {/* Date toggle */}
        <div className="flex rounded-lg border border-slate-200 bg-white overflow-hidden text-[11px] font-semibold">
          {[{ label: "Today", value: today }, { label: "Yesterday", value: yesterday }].map((d) => (
            <button
              key={d.value}
              type="button"
              onClick={() => setDate(d.value)}
              className={`px-3 py-1.5 transition-colors ${date === d.value ? "bg-blue-600 text-white" : "text-slate-500 hover:bg-slate-50"}`}
            >
              {d.label}
            </button>
          ))}
        </div>

        {/* Auto-refresh */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition-colors ${autoRefresh ? "bg-blue-100 text-blue-700" : "border border-slate-200 text-slate-500 hover:bg-slate-50"}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${autoRefresh ? "bg-blue-500 animate-pulse" : "bg-slate-300"}`} />
            Auto {autoRefresh ? "ON" : "OFF"}
          </button>
          {autoRefresh && (
            <select
              value={refreshSecs}
              onChange={(e) => setRefreshSecs(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-600"
            >
              <option value={30}>30s</option>
              <option value={60}>1m</option>
              <option value={120}>2m</option>
              <option value={300}>5m</option>
            </select>
          )}
        </div>

        {/* Scan button */}
        <button
          type="button"
          onClick={handleScan}
          disabled={scanning}
          className="ml-auto flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors shadow-sm"
        >
          {scanning ? (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Scanning…
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              Scan Now
            </>
          )}
        </button>
      </div>

      {/* ── Error ── */}
      {scanError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{scanError}</div>
      )}

      {/* ── Empty state ── */}
      {!scanResult && !scanning && !scanError && (
        <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 py-20 text-center">
          <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center mb-4">
            <svg className="w-6 h-6 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <p className="text-sm font-semibold text-slate-600">No scan yet</p>
          <p className="text-xs text-slate-400 mt-1">Select an index and click <strong>Scan Now</strong> to find live signals</p>
        </div>
      )}

      {/* ── Main layout: chart + signals panel ── */}
      {scanResult && (
        <div className="flex gap-4 items-start">

          {/* Chart (left) */}
          <div className="flex-1 min-w-0 space-y-2">
            {/* Chart header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-sm font-bold text-slate-800">{activeIndex.label}</span>
                {liveLtp && (
                  <span className="text-sm font-mono font-bold text-slate-700">₹{fmt(liveLtp, 2)}</span>
                )}
                {scanResult.market_state && (
                  <MarketStateBadge ms={scanResult.market_state} />
                )}
                {!isLive && (
                  <span className="text-[10px] font-semibold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">Historical · {scanResult.date}</span>
                )}
              </div>
              <span className="text-[10px] text-slate-400">5m · {scanResult.candle_count} candles · {signals.length} signal{signals.length !== 1 ? "s" : ""}</span>
            </div>

            {/* Chart */}
            <LightweightChart
              symbol={activeIndex.symbol}
              interval="5minute"
              height={420}
              theme="dark"
              externalData={externalCandles}
              indicators={CHART_INDICATORS}
              priceLines={priceLines}
              markers={markers}
              liveLtp={liveLtp}
            />

            {/* Market state reasons */}
            {scanResult.market_state?.reasons?.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {scanResult.market_state.reasons.map((r, i) => (
                  <span key={i} className="text-[10px] bg-slate-100 text-slate-600 rounded-full px-2.5 py-1">{r}</span>
                ))}
              </div>
            )}
          </div>

          {/* Right panel: signals + risk */}
          <div className="w-80 shrink-0 space-y-3">

            {/* Strategies used */}
            {scanResult.selected_strategies?.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-2">Strategies Active</p>
                <div className="flex flex-wrap gap-1.5">
                  {scanResult.selected_strategies.map((s) => (
                    <span key={s.id} className="text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-100 rounded-full px-2 py-0.5">{s.name}</span>
                  ))}
                </div>
              </div>
            )}

            {/* Signals */}
            {signals.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
                <p className="text-sm text-slate-500">No signals detected for this session.</p>
                <p className="text-xs text-slate-400 mt-1">Market may be in low-momentum or pre-open phase.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {signals.map((sig, idx) => (
                  <SignalCard
                    key={idx}
                    signal={sig}
                    rank={idx + 1}
                    selected={selectedIdx === idx}
                    simResult={simResults[idx] ?? null}
                    simLoading={simLoadingIdx === idx}
                    onSelect={() => setSelectedIdx(idx === selectedIdx ? null : idx)}
                    onSimulate={() => handleSimulate(idx)}
                    onExecute={() => setConfirmSignal(sig)}
                    onCloseSim={() => setSimResults((p) => { const n = { ...p }; delete n[idx]; return n; })}
                  />
                ))}
              </div>
            )}

            {/* Risk Guard */}
            {scanResult.risk && (
              <RiskGuard risk={scanResult.risk} ks={scanResult.kill_switch} />
            )}
          </div>
        </div>
      )}

      {/* ── Confirm modal ── */}
      {confirmSignal && (
        <ConfirmModal
          signal={confirmSignal}
          onConfirm={handleConfirmExecute}
          onCancel={() => setConfirmSignal(null)}
          loading={executing}
        />
      )}

      {/* ── Toast ── */}
      {execToast && (
        <div className={`fixed bottom-6 right-6 z-50 flex items-center gap-3 rounded-xl px-4 py-3 shadow-lg text-sm font-semibold
          ${execToast.ok ? "bg-emerald-600 text-white" : "bg-red-600 text-white"}`}>
          {execToast.ok ? (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          ) : (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          )}
          {execToast.msg}
        </div>
      )}
    </div>
  );
}
