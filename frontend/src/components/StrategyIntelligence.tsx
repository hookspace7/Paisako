import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { usePriceStream } from "../hooks/usePriceStream";
import {
  evaluateStrategies,
  getStrategyConfig,
  listStrategies,
  patchStrategyConfig,
  saveStrategy,
  validateSignalWithAI,
  type StrategySignal,
  type StrategyRuntime,
} from "../api/strategy";
import StrategyBacktestPanel from "./StrategyBacktestPanel";
import ChartWithControls from "./ChartWithControls";
import type { IndicatorConfig } from "./LightweightChart";
import Modal from "./Modal";
import {
  EXECUTION_MODE_HELP,
  INDICATOR_GLOSSARY,
  RISK_PROFILE_HELP,
  STRATEGY_CHART_PRESETS,
} from "../content/strategyEducation";

const MODES = [
  { value: "SIGNAL_ONLY", label: "Signal only" },
  { value: "SEMI_AUTO", label: "Semi-auto (confirm in Trade)" },
  { value: "FULL_AUTO", label: "Full auto (risk-checked)" },
];

const RISK = ["CONSERVATIVE", "MODERATE", "AGGRESSIVE"] as const;

type DiscoverFilter = "all" | "swing" | "intraday" | "options";

const DISCOVER_TABS: { key: DiscoverFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "swing", label: "Equity swing" },
  { key: "intraday", label: "Equity intraday" },
  { key: "options", label: "Options" },
];

function categoryShortLabel(cat: string): string {
  if (cat === "swing") return "Swing";
  if (cat === "intraday") return "Intraday";
  if (cat === "options") return "Options";
  return "Custom";
}

function strategyCategory(s: Record<string, unknown>): string {
  const c = s.discover_category;
  return typeof c === "string" ? c : "custom";
}

function ConfidenceMeter({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="w-full max-w-xs">
      <div className="flex justify-between text-xs text-slate-500 mb-1">
        <span>Confidence</span>
        <span className="font-mono font-semibold text-slate-800">{v.toFixed(0)}%</span>
      </div>
      <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-amber-400 via-emerald-500 to-emerald-600 transition-all duration-300"
          style={{ width: `${v}%` }}
        />
      </div>
    </div>
  );
}

function HelpDetails({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="text-xs text-slate-600 group">
      <summary className="cursor-pointer text-blue-600 hover:text-blue-800 font-medium list-none flex items-center gap-1">
        <span className="group-open:rotate-90 transition-transform inline-block">▸</span>
        {title}
      </summary>
      <div className="mt-2 pl-4 border-l-2 border-slate-200 text-slate-600 leading-relaxed">{children}</div>
    </details>
  );
}

function strategyField(s: Record<string, unknown>, key: string): string | undefined {
  const v = s[key];
  return typeof v === "string" ? v : undefined;
}

function strategyStringList(s: Record<string, unknown>, key: string): string[] {
  const v = s[key];
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string");
}

function StrategyExplanationBody({
  b,
  isBuiltin,
}: {
  b: Record<string, unknown>;
  isBuiltin: boolean;
}) {
  return (
    <div className="space-y-3 text-xs text-slate-700">
      {strategyField(b, "summary") && (
        <p className="text-sm text-slate-800 font-medium leading-relaxed">{strategyField(b, "summary")}</p>
      )}
      {isBuiltin ? (
        <>
          {strategyField(b, "for_beginners") && (
            <p className="leading-relaxed">
              <strong className="text-slate-800">For beginners: </strong>
              {strategyField(b, "for_beginners")}
            </p>
          )}
          {strategyField(b, "chart_explanation") && (
            <p className="leading-relaxed">
              <strong className="text-slate-800">On the chart: </strong>
              {strategyField(b, "chart_explanation")}
            </p>
          )}
          {strategyStringList(b, "indicators_explained").length > 0 && (
            <ul className="list-disc list-inside space-y-1 text-slate-600">
              {strategyStringList(b, "indicators_explained").map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          )}
          {strategyField(b, "when_to_expect_signals") && (
            <p>
              <strong className="text-slate-800">When it tends to fire: </strong>
              {strategyField(b, "when_to_expect_signals")}
            </p>
          )}
          {strategyField(b, "risks") && (
            <p className="text-amber-900 bg-amber-50 border border-amber-100 rounded-lg p-3 text-xs leading-relaxed">
              <strong>Risks: </strong>
              {strategyField(b, "risks")}
            </p>
          )}
        </>
      ) : (
        <p className="text-slate-600 leading-relaxed">
          This is a <strong>custom</strong> strategy. Review its conditions with someone you trust before relying on
          it; we don’t auto-generate beginner explanations for user-defined rules.
        </p>
      )}
      <details className="text-[11px] text-slate-500">
        <summary className="cursor-pointer text-slate-600">Technical conditions (JSON rules)</summary>
        <pre className="mt-2 p-2 rounded-lg bg-slate-900 text-slate-100 overflow-x-auto text-[10px]">
          {JSON.stringify(b.conditions ?? [], null, 2)}
        </pre>
      </details>
    </div>
  );
}

export default function StrategyIntelligence() {
  const [runtime, setRuntime] = useState<StrategyRuntime | null>(null);
  const [riskSnap, setRiskSnap] = useState<Record<string, unknown> | null>(null);
  const [builtin, setBuiltin] = useState<Record<string, unknown>[]>([]);
  const [userStrategies, setUserStrategies] = useState<Record<string, unknown>[]>([]);
  const [enabledIds, setEnabledIds] = useState<string[]>([]);
  const [tradeSymbol, setTradeSymbol] = useState("");
  const [wsSymbol, setWsSymbol] = useState("NSE:NIFTY 50");
  const [signals, setSignals] = useState<StrategySignal[]>([]);
  const [aiByKey, setAiByKey] = useState<Record<string, { reasoning?: string; adjusted?: number; error?: string }>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [learnModalStrategy, setLearnModalStrategy] = useState<Record<string, unknown> | null>(null);
  const [modalChartIndicators, setModalChartIndicators] = useState<IndicatorConfig[]>([]);
  const [indicatorGuideOpen, setIndicatorGuideOpen] = useState(false);
  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilter>("all");
  const [discoverSearch, setDiscoverSearch] = useState("");
  const [selectedDiscoverId, setSelectedDiscoverId] = useState<string>("");

  const refreshAll = useCallback(async () => {
    setErr(null);
    try {
      const [cfg, lib] = await Promise.all([getStrategyConfig(), listStrategies()]);
      setRuntime(cfg.runtime);
      setRiskSnap(cfg.risk);
      setBuiltin(lib.builtin);
      setUserStrategies(lib.user ?? []);
      setEnabledIds(cfg.runtime.enabled_strategy_ids ?? []);
      if (cfg.runtime.trade_symbol) setTradeSymbol(cfg.runtime.trade_symbol);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed to load strategy config");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const onWsMessage = useCallback((data: Record<string, unknown>) => {
    if (data.type === "strategy_signal" && data.data && typeof data.data === "object") {
      const sig = data.data as StrategySignal;
      setSignals((prev) => [sig, ...prev].slice(0, 50));
    }
    if (data.type === "strategy_auto_executed" && data.data) {
      setSignals((prev) =>
        [
          {
            symbol: "AUTO",
            signal: "EXECUTED",
            entry: 0,
            stop_loss: 0,
            target: 0,
            confidence: 100,
            strategy: JSON.stringify(data.data).slice(0, 120),
            mode: "FULL_AUTO",
            timestamp: new Date().toISOString(),
          },
          ...prev,
        ].slice(0, 50)
      );
    }
  }, []);

  const streamKeys = useMemo(() => (wsSymbol.trim() ? [wsSymbol.trim()] : []), [wsSymbol]);
  const streamLtp = usePriceStream(streamKeys, { onWsMessage });
  const liveLtp = wsSymbol.trim() ? streamLtp[wsSymbol.trim()] : undefined;

  const openLearnModal = (b: Record<string, unknown>) => {
    const id = String(b.id ?? "");
    const preset = STRATEGY_CHART_PRESETS[id];
    setModalChartIndicators(preset?.map((c) => ({ ...c })) ?? []);
    setLearnModalStrategy(b);
  };

  const closeLearnModal = () => {
    setLearnModalStrategy(null);
    setModalChartIndicators([]);
  };

  const learnModalId = learnModalStrategy ? String(learnModalStrategy.id ?? "") : "";
  const learnModalHasChart = modalChartIndicators.length > 0;

  const allStrategies = useMemo(() => [...builtin, ...userStrategies], [builtin, userStrategies]);

  const filteredDiscoverStrategies = useMemo(() => {
    const q = discoverSearch.trim().toLowerCase();
    return allStrategies.filter((s) => {
      const id = String(s.id ?? "");
      const name = String(s.strategy_name ?? id).toLowerCase();
      if (q && !name.includes(q) && !id.toLowerCase().includes(q)) return false;
      const cat = strategyCategory(s);
      if (discoverFilter === "all") return true;
      if (discoverFilter === "swing") return cat === "swing";
      if (discoverFilter === "intraday") return cat === "intraday";
      if (discoverFilter === "options") return cat === "options";
      return false;
    });
  }, [allStrategies, discoverFilter, discoverSearch]);

  useEffect(() => {
    if (!filteredDiscoverStrategies.length) {
      setSelectedDiscoverId("");
      return;
    }
    const ok = filteredDiscoverStrategies.some((s) => String(s.id) === selectedDiscoverId);
    if (!ok) setSelectedDiscoverId(String(filteredDiscoverStrategies[0].id));
  }, [filteredDiscoverStrategies, selectedDiscoverId]);

  const selectedDiscoverStrategy = useMemo(
    () => allStrategies.find((s) => String(s.id) === selectedDiscoverId) ?? null,
    [allStrategies, selectedDiscoverId]
  );

  const toggleBuiltin = (id: string) => {
    setEnabledIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const applyEnabled = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await patchStrategyConfig({ enabled_strategy_ids: enabledIds });
      setRuntime(r.runtime);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const applyMode = async (execution_mode: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await patchStrategyConfig({ execution_mode });
      setRuntime(r.runtime);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const applyRisk = async (risk_profile: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await patchStrategyConfig({ risk_profile });
      setRuntime(r.runtime);
      setRiskSnap(r.risk);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const applyTradeSymbol = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await patchStrategyConfig({ trade_symbol: tradeSymbol.trim() || null });
      setRuntime(r.runtime);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const runEvaluate = async () => {
    if (!wsSymbol.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await evaluateStrategies(wsSymbol.trim());
      setSignals((prev) => [...(res.signals || []), ...prev].slice(0, 50));
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Evaluate failed");
    } finally {
      setBusy(false);
    }
  };

  const runAi = async (sig: StrategySignal) => {
    const key = `${sig.timestamp}-${sig.strategy}`;
    setBusy(true);
    try {
      const out = await validateSignalWithAI(sig);
      setAiByKey((prev) => ({
        ...prev,
        [key]: {
          reasoning: out.reasoning,
          adjusted: out.adjusted_confidence ?? out.confidence,
          error: out.error,
        },
      }));
    } finally {
      setBusy(false);
    }
  };

  const copySelectedStrategy = async () => {
    if (!selectedDiscoverStrategy) return;
    setBusy(true);
    setErr(null);
    try {
      const raw = { ...selectedDiscoverStrategy } as Record<string, unknown>;
      delete raw.id;
      raw.strategy_name = `${String(selectedDiscoverStrategy.strategy_name ?? "Strategy")} (copy)`;
      await saveStrategy(raw);
      await refreshAll();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Copy failed");
    } finally {
      setBusy(false);
    }
  };

  if (loading || !runtime) {
    return (
      <div className="max-w-5xl mx-auto p-6 text-slate-600">
        Loading strategy intelligence…
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <Modal
        open={indicatorGuideOpen}
        onClose={() => setIndicatorGuideOpen(false)}
        title="Indicator guide (plain English)"
        extraWide
      >
        <p className="text-xs text-slate-600 mb-4">
          Read these before enabling strategies. Nothing here is financial advice.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {INDICATOR_GLOSSARY.map((g) => (
            <div key={g.term} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <h3 className="font-semibold text-slate-900 text-sm">{g.term}</h3>
              <p className="text-xs text-slate-700 mt-1 font-medium leading-relaxed">{g.short}</p>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">{g.detail}</p>
            </div>
          ))}
        </div>
      </Modal>

      <Modal
        open={!!learnModalStrategy}
        onClose={closeLearnModal}
        title={learnModalStrategy ? String(learnModalStrategy.strategy_name ?? learnModalStrategy.id ?? "Strategy") : ""}
        variant="strategy"
        headerBadge="Guide"
        extraWide
      >
        {learnModalStrategy && (
          <div className="space-y-6">
            <StrategyExplanationBody
              b={learnModalStrategy}
              isBuiltin={learnModalId.startsWith("builtin_")}
            />

            {learnModalHasChart ? (
              <div className="rounded-xl border border-[#0a4d6e]/20 bg-white p-3 shadow-sm space-y-2">
                <h3 className="text-sm font-bold text-[#003F5C]">Chart preview</h3>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Same symbol as <strong>Stream &amp; evaluate</strong> below ({wsSymbol.trim() || "—"}). Daily candles
                  are an approximation; use the{" "}
                  <Link to="/chart" className="text-cyan-700 underline font-medium" onClick={closeLearnModal}>
                    Charts
                  </Link>{" "}
                  tab for intraday intervals. Turn indicators on/off in the chart toolbar.
                </p>
                <ChartWithControls
                  key={learnModalId || "modal-chart"}
                  symbol={wsSymbol.trim() || "NSE:NIFTY 50"}
                  height={340}
                  variant="light"
                  liveLtp={liveLtp}
                  defaultIndicators={modalChartIndicators}
                />
              </div>
            ) : (
              <p className="text-xs text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                No automated chart preset for this strategy — open{" "}
                <Link to="/chart" className="text-blue-600 underline" onClick={closeLearnModal}>
                  Charts
                </Link>{" "}
                to add indicators manually.
              </p>
            )}
          </div>
        )}
      </Modal>

      <div>
        <h1 className="text-2xl font-bold text-slate-900">Strategy intelligence</h1>
        <p className="text-slate-600 text-sm mt-1">
          Rules + indicators turn into signals. Open <strong>Learn more</strong> on any strategy for a popup with
          explanation and chart — nothing here is personal financial advice.
        </p>
      </div>

      <div className="rounded-2xl border border-blue-200 bg-blue-50/80 p-4 space-y-2">
        <h2 className="font-semibold text-blue-900 text-sm">New to trading or to this app?</h2>
        <ul className="text-sm text-blue-900/90 space-y-1 list-disc list-inside">
          <li>
            <button
              type="button"
              onClick={() => setIndicatorGuideOpen(true)}
              className="font-semibold text-blue-800 underline hover:no-underline"
            >
              Open indicator guide
            </button>{" "}
            — EMA, VWAP, RSI, PCR, etc. in simple language (popup).
          </li>
          <li>
            Use <strong>Learn more</strong> on each strategy — explanation + optional chart in a popup (saves space on
            this page).
          </li>
          <li>
            Start with <strong>Signal only</strong> mode until you understand risk — then consider semi-auto or full
            auto.
          </li>
        </ul>
        <p className="text-xs text-blue-800/80 pt-1">
          <Link to="/chart/NSE%3ANIFTY%2050" className="underline font-medium hover:no-underline">
            Open full chart workspace →
          </Link>
        </p>
      </div>

      {err && (
        <div className="rounded-xl border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm">
          {err}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setIndicatorGuideOpen(true)}
          className="text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 shadow-sm"
        >
          Indicator guide
        </button>
        <span className="text-xs text-slate-500">Opens in a popup — keeps this page compact.</span>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <h2 className="font-semibold text-slate-900">Execution mode</h2>
          <select
            className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
            value={runtime.execution_mode}
            disabled={busy}
            onChange={(e) => applyMode(e.target.value)}
          >
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
          <div className="space-y-2">
            {EXECUTION_MODE_HELP.map((h) => (
              <HelpDetails key={h.value} title={h.title}>
                {h.body}
              </HelpDetails>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <h2 className="font-semibold text-slate-900">Risk profile</h2>
          <div className="flex flex-wrap gap-2">
            {RISK.map((r) => (
              <button
                key={r}
                type="button"
                disabled={busy}
                onClick={() => applyRisk(r)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  riskSnap?.profile === r
                    ? "bg-blue-500 text-white border-blue-500"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <div className="space-y-2">
            {RISK_PROFILE_HELP.map((h) => (
              <HelpDetails key={h.value} title={h.title}>
                {h.body}
              </HelpDetails>
            ))}
          </div>
          {riskSnap && (
            <ul className="text-xs text-slate-600 space-y-1 font-mono border-t border-slate-100 pt-2">
              <li>
                Trades today: {String(riskSnap.trades_today)} / {String(riskSnap.max_trades_per_day)}
              </li>
              <li>Kill switch: {String(riskSnap.kill_switch)}</li>
            </ul>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="font-semibold text-slate-900">Strategies</h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              <strong>Left:</strong> browse and enable strategies. <strong>Right:</strong> read the logic and run a{" "}
              <strong>hypothetical backtest</strong> on historical data (simulated — not live trading). Checkboxes only
              affect <strong>Stream &amp; evaluate</strong> below; leave all unchecked to evaluate every strategy.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
          {DISCOVER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setDiscoverFilter(tab.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors ${
                discoverFilter === tab.key
                  ? "bg-sky-100 text-sky-900 border-sky-400"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(280px,360px)_1fr] lg:gap-6 lg:items-stretch">
          <div className="space-y-3 min-w-0 flex flex-col">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Strategy list</p>
            <input
              type="search"
              placeholder="Search by name…"
              value={discoverSearch}
              onChange={(e) => setDiscoverSearch(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <div className="space-y-2 max-h-[min(28rem,55vh)] overflow-y-auto pr-1">
              {filteredDiscoverStrategies.length === 0 ? (
                <p className="text-sm text-slate-500">No strategies match this filter or search.</p>
              ) : (
                filteredDiscoverStrategies.map((b) => {
                  const id = String(b.id ?? "");
                  const name = String(b.strategy_name ?? id);
                  const cat = strategyCategory(b);
                  const tf = strategyField(b, "timeframe_label") ?? "—";
                  const badge = strategyField(b, "badge") ?? "Basic";
                  const selected = id === selectedDiscoverId;
                  return (
                    <div
                      key={id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedDiscoverId(id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedDiscoverId(id);
                        }
                      }}
                      className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                        selected
                          ? "border-sky-400 bg-sky-50/90 shadow-sm"
                          : "border-slate-100 bg-slate-50/80 hover:border-slate-200"
                      }`}
                    >
                      <div className="flex flex-wrap items-start gap-2">
                        <label
                          className="flex items-center gap-2 text-sm cursor-pointer shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={enabledIds.includes(id)}
                            onChange={() => toggleBuiltin(id)}
                          />
                        </label>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-slate-900 leading-snug">{name}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                            <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-medium text-slate-700">
                              {badge}
                            </span>
                            <span>{categoryShortLabel(cat)}</span>
                            <span className="font-mono">{tf}</span>
                            <span
                              className={
                                String(b.signal) === "PUT"
                                  ? "text-rose-600 font-mono"
                                  : "text-emerald-600 font-mono"
                              }
                            >
                              {String(b.signal)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={applyEnabled}
              className="btn btn-primary !py-2 text-sm w-full sm:w-auto"
            >
              Save enabled strategies
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-gradient-to-b from-slate-50/80 to-white min-w-0 flex flex-col shadow-sm overflow-hidden">
            <div className="border-b border-slate-200/80 bg-white/90 px-4 py-3 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Hypothetical backtest</span>
                <span className="rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 text-[10px] font-semibold">
                  Simulated
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Results use historical prices and simplified fills — for learning only, not a forecast of live P&amp;L.
              </p>
            </div>
            <div className="p-4 space-y-4 flex-1 min-h-0 flex flex-col">
              {selectedDiscoverStrategy ? (
                <>
                  <div className="space-y-2 shrink-0">
                    <h3 className="text-lg font-semibold text-slate-900">
                      {String(selectedDiscoverStrategy.strategy_name ?? selectedDiscoverId)}
                    </h3>
                    {strategyField(selectedDiscoverStrategy, "summary") && (
                      <p className="text-sm text-slate-700 leading-relaxed">
                        {strategyField(selectedDiscoverStrategy, "summary")}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="text-xs px-3 py-1.5 rounded-lg border border-cyan-200 bg-cyan-50 text-cyan-900 hover:bg-cyan-100 font-medium"
                        onClick={() => openLearnModal(selectedDiscoverStrategy)}
                      >
                        Learn more
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={copySelectedStrategy}
                        className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 font-medium disabled:opacity-50"
                      >
                        Copy strategy
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 min-h-0">
                    <StrategyBacktestPanel
                      strategies={allStrategies}
                      defaultSymbol={wsSymbol.trim() || "NSE:NIFTY 50"}
                      lockedStrategyId={selectedDiscoverId}
                      variant="embed"
                    />
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-500">
                  Select a strategy on the left to see its description and run a hypothetical backtest.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <h2 className="font-semibold text-slate-900">Stream &amp; evaluate</h2>
        <p className="text-xs text-slate-500">
          Symbol here is used for WebSocket ticks, evaluation, and the chart inside <strong>Learn more</strong>.
        </p>
        <div className="flex flex-wrap gap-2 items-end">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs text-slate-500 mb-1">WebSocket symbol (Kite key)</label>
            <input
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={wsSymbol}
              onChange={(e) => setWsSymbol(e.target.value)}
              placeholder="NSE:NIFTY 50"
            />
          </div>
          <button type="button" disabled={busy} onClick={runEvaluate} className="btn btn-secondary !py-2 text-sm">
            Evaluate now
          </button>
        </div>
        <div className="flex flex-wrap gap-2 items-end">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs text-slate-500 mb-1">Full-auto trade symbol (optional)</label>
            <input
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={tradeSymbol}
              onChange={(e) => setTradeSymbol(e.target.value)}
              placeholder="NFO:NIFTY25MARFUT"
            />
          </div>
          <button type="button" disabled={busy} onClick={applyTradeSymbol} className="btn btn-secondary !py-2 text-sm">
            Save trade symbol
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        <h2 className="font-semibold text-slate-900">Live signals</h2>
        {signals.length === 0 ? (
          <p className="text-sm text-slate-500">No signals yet — subscribe via WebSocket or run evaluate.</p>
        ) : (
          <ul className="space-y-4">
            {signals.map((sig, i) => {
              const key = `${sig.timestamp}-${sig.strategy}-${i}`;
              const ai = aiByKey[`${sig.timestamp}-${sig.strategy}`];
              return (
                <li
                  key={key}
                  className="border border-slate-100 rounded-xl p-3 bg-slate-50/80"
                >
                  <div className="flex flex-wrap gap-3 justify-between items-start">
                    <div>
                      <div className="font-mono text-sm font-semibold text-slate-900">
                        {sig.symbol} ·{" "}
                        <span className={sig.signal === "PUT" ? "text-rose-600" : "text-emerald-600"}>
                          {sig.signal}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">{sig.strategy}</div>
                      <div className="text-xs text-slate-600 mt-2 space-x-3">
                        <span>E {sig.entry}</span>
                        <span>SL {sig.stop_loss}</span>
                        <span>T {sig.target}</span>
                        <span className="text-slate-400">{sig.mode}</span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      <ConfidenceMeter value={Number(sig.confidence) || 0} />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runAi(sig)}
                        className="text-xs px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50"
                      >
                        AI validate
                      </button>
                    </div>
                  </div>
                  {ai && (
                    <div className="mt-2 text-xs text-slate-700 border-t border-slate-200 pt-2">
                      {ai.error && <span className="text-red-600">{ai.error}</span>}
                      {!ai.error && (
                        <>
                          {ai.adjusted != null && (
                            <div className="mb-1">Adjusted confidence: {ai.adjusted}</div>
                          )}
                          {ai.reasoning && <p className="whitespace-pre-wrap">{ai.reasoning}</p>}
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
