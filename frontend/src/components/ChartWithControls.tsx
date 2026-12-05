import { useState, useEffect, useMemo, useCallback } from "react";
import { Activity, BarChart3, CandlestickChart, Check, ChevronDown, CirclePause, Layers, Plus, RefreshCw, ShieldCheck, TrendingDown, TrendingUp, X } from "lucide-react";
import LightweightChart, { CHART_INTERVALS, type ChartInterval, type ChartType, type PriceLineConfig, type IndicatorConfig, type PriceLineDragPayload } from "./LightweightChart";
import { getSmcAnalysis, type SmcAnalysis } from "../api/market";
import "./TradeChart.css";

const DEFAULT_INDICATORS: IndicatorConfig[] = [
  { id: "trend-21", type: "ema", period: 21, color: "#0891b2" },
  { id: "trend-50", type: "ema", period: 50, color: "#d97706" },
  { id: "relative-volume", type: "volume" },
];

export interface ChartWithControlsProps {
  symbol: string;
  height?: number;
  defaultTriggerPrice?: string;
  onCreateSignalFromLine?: (price: number, condition: "above" | "below") => void;
  variant?: "light" | "dark";
  signalPriceLines?: PriceLineConfig[];
  liveLtp?: number | null;
  onSignalPriceLineDragEnd?: (payload: PriceLineDragPayload) => void;
  defaultIndicators?: IndicatorConfig[];
  initialInterval?: ChartInterval;
  compactHeader?: boolean;
  collapsibleAnalysis?: boolean;
}

export default function ChartWithControls({ symbol, height = 450, defaultTriggerPrice = "", onCreateSignalFromLine,
  variant = "dark", signalPriceLines = [], onSignalPriceLineDragEnd, initialInterval, compactHeader, collapsibleAnalysis, liveLtp }: ChartWithControlsProps) {
  const [interval, setInterval] = useState<ChartInterval>(initialInterval ?? (symbol.startsWith("DELTA:") ? "60minute" : "day"));
  const [chartType, setChartType] = useState<ChartType>("candlestick");
  const [showTrend, setShowTrend] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [showSmc, setShowSmc] = useState(true);
  const [showLevels, setShowLevels] = useState(false);
  const [snapshot, setAnalysis] = useState<SmcAnalysis | null>(null);
  const analysis = snapshot?.symbol === symbol && snapshot?.interval === interval ? snapshot : null;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [drafts, setDrafts] = useState<PriceLineConfig[]>([]);
  const [newPrice, setNewPrice] = useState(defaultTriggerPrice);
  const [lineForm, setLineForm] = useState(false);
  const [condition, setCondition] = useState<"above" | "below">("above");

  useEffect(() => { setDrafts([]); setNewPrice(defaultTriggerPrice); }, [symbol, defaultTriggerPrice]);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    setAnalysis(null);
    setError(null);
    setUpdated(null);
    const load = async () => {
      setLoading(true);
      try {
        const snapshot = await getSmcAnalysis(symbol, interval, 180);
        if (!cancelled) { setAnalysis({ ...snapshot, symbol, interval }); setUpdated(new Date()); setError(null); }
      } catch {
        if (!cancelled) setError("Market data is unavailable. Trade validation is paused.");
      } finally {
        if (!cancelled) { setLoading(false); timer = setTimeout(load, 30_000); }
      }
    };
    void load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [symbol, interval, refresh]);

  const validation = analysis?.validation;
  const stale = Boolean(error || validation?.quality.stale);
  const signal = stale ? "WAIT" : validation?.signal || "WAIT";
  const direction = validation?.trend || "neutral";
  const levels = validation?.levels;
  const rows = analysis?.chart_candles;
  const last = rows?.[rows.length - 1];
  const crypto = symbol.startsWith("DELTA:") || /BTC|ETH|SOL|XAUT|GOLD|PAXG/.test(symbol);
  const quoteCurrency = crypto ? "USD" : "INR";
  const formatPrice = (value: number | null | undefined) => value == null ? "--" : new Intl.NumberFormat("en-US", { maximumFractionDigits: value < 1 ? 6 : 2 }).format(value);
  const indicators = useMemo(() => DEFAULT_INDICATORS.filter(i => i.type === "volume" ? showVolume : showTrend), [showTrend, showVolume]);
  const priceLines = useMemo(() => [
    ...signalPriceLines, ...drafts,
    ...(showLevels && levels && !stale ? [
      { id: "check-reference", price: levels.reference, label: "Reference", color: "#64748b" },
      { id: "check-invalidation", price: levels.invalidation, label: "Invalidation", color: "#e11d48" },
      { id: "check-target", price: levels.target, label: "2R scenario", color: "#059669" },
    ] : []),
  ], [signalPriceLines, drafts, showLevels, levels, stale]);
  const handleDrag = useCallback((payload: PriceLineDragPayload) => {
    if (payload.signalId) onSignalPriceLineDragEnd?.(payload);
  }, [onSignalPriceLineDragEnd]);
  const addLevel = () => {
    const price = Number(newPrice);
    if (!Number.isFinite(price) || price <= 0) return;
    setDrafts(current => [...current, { id: `level-${Date.now()}`, price, label: condition === "above" ? "Breakout" : "Breakdown", color: condition === "above" ? "#059669" : "#e11d48" }]);
    onCreateSignalFromLine?.(price, condition);
    setNewPrice(""); setLineForm(false);
  };
  const SignalIcon = signal === "BUY" ? TrendingUp : signal === "SELL" ? TrendingDown : CirclePause;
  const checkIcons = [TrendingUp, Activity, ShieldCheck, BarChart3, Layers];

  const analysisPanel = <section className="tc-validation" aria-label="Trade validation">
      <div className="tc-verdict"><div className={`tc-signal tc-${signal.toLowerCase()}`}><SignalIcon size={22} /><div><strong>{signal === "BUY" ? "Long setup" : signal === "SELL" ? "Short setup" : "Wait for confirmation"}</strong><p>{stale ? "Fresh completed candles are needed." : validation?.summary || "Checking the latest completed candles."}</p></div></div>
        <div className="tc-agreement"><strong>{stale ? "--" : validation?.agreement ?? 0}<span> / 5</span></strong><span>checks aligned</span></div>
      </div>
      <div className="tc-checks">{(validation?.checks || ["EMA 21 / 50", "RSI 14", "ATR 14", "Relative volume", "SMC structure"].map((name, i) => ({ id: String(i), name, status: "unavailable", value: null, detail: "Awaiting completed candles", passed: false }))).map((check, index) => {
        const Icon = checkIcons[index];
        return <div className="tc-check" key={check.id}><div className="tc-check-name"><Icon size={15} /><span>{check.name}</span>{check.passed && !stale ? <Check className="tc-pass" size={15} /> : <span className="tc-pending" />}</div>
          <strong className={stale ? "" : check.status === "bullish" ? "tc-positive" : check.status === "bearish" ? "tc-negative" : ""}>{stale ? "--" : check.id === "trend" ? direction === "neutral" ? "Range / mixed" : direction === "bullish" ? "Uptrend" : "Downtrend" : check.value == null ? "--" : typeof check.value === "number" ? `${formatPrice(check.value)}${check.id === "volume" ? "x" : ""}` : check.value}</strong>
          <p>{stale ? "Validation paused" : check.detail}</p></div>;
      })}</div>
      {validation && <details className="tc-details"><summary><span>Trade check details</span><ChevronDown size={16} /></summary><div className="tc-detail-content">
        <div><h3>{validation.blockers.length ? "Before considering an entry" : "All five checks agree"}</h3><ul>{(stale ? ["Wait for fresh market data"] : validation.blockers.length ? validation.blockers : ["Trend, momentum, volatility, participation and structure are aligned at the last close."]).map(reason => <li key={reason}>{reason}</li>)}</ul></div>
        {levels && !stale && <div><h3>Last-close scenario ({quoteCurrency})</h3><dl><div><dt>Reference</dt><dd>{formatPrice(levels.reference)}</dd></div><div><dt>Invalidation</dt><dd>{formatPrice(levels.invalidation)}</dd></div><div><dt>2R objective</dt><dd>{formatPrice(levels.target)}</dd></div></dl><p className="tc-scenario-note">Before fees and slippage. Recheck at your intended entry.</p></div>}
      </div></details>}
      <footer className="tc-footnote"><span>{validation?.quality.as_of ? `Completed candle ${new Date(validation.quality.as_of).toLocaleString()} · ${validation.quality.closed_bars} bars` : "Waiting for completed candles"}</span><span>Rule agreement, not win probability</span></footer>
    </section>;

  return <div className={`trade-chart ${variant === "dark" ? "trade-chart-dark" : ""}`}>
    {!compactHeader && <header className="tc-heading">
      <div><div className="tc-symbol">{symbol.split(":").pop()} <span>{quoteCurrency}</span></div>
        <div className="tc-price">{formatPrice(last?.close)} <span className="tc-feed">{stale ? "Feed delayed" : updated && analysis ? `${crypto ? "Delta" : "Broker"} snapshot` : "Connecting"}</span></div>
      </div>
      <div className="tc-heading-actions"><span className="tc-updated">{updated ? `Updated ${updated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Fetching candles"}</span>
        <button className="tc-icon" title="Refresh market data" aria-label="Refresh market data" disabled={loading} onClick={() => setRefresh(x => x + 1)}><RefreshCw size={17} className={loading ? "animate-spin" : ""} /></button>
      </div>
    </header>}
    <div className="tc-toolbar">
      <div className="tc-intervals" role="group" aria-label="Candle interval">{CHART_INTERVALS.map(item => <button key={item.value} aria-pressed={interval === item.value} onClick={() => setInterval(item.value)}>{item.label}</button>)}</div>
      <div className="tc-chart-tools">{compactHeader && <button className="tc-icon" aria-label="Refresh market data" title="Refresh market data" disabled={loading} onClick={() => setRefresh(x => x + 1)}><RefreshCw size={16} /></button>}<label className="tc-type"><CandlestickChart size={16} /><select aria-label="Chart type" value={chartType} onChange={e => setChartType(e.target.value as ChartType)}><option value="candlestick">Candles</option><option value="line">Line</option><option value="area">Area</option></select></label>
        <button className="tc-icon" aria-label="Add price level" title="Add price level" aria-expanded={lineForm} onClick={() => setLineForm(v => !v)}><Plus size={17} /></button>
      </div>
    </div>
    <div className="tc-overlays">
      <label><input type="checkbox" checked={showTrend} onChange={e => setShowTrend(e.target.checked)} /><i style={{ background: "#0891b2" }} />EMA 21 <i style={{ background: "#d97706" }} />50</label>
      <label><input type="checkbox" checked={showVolume} onChange={e => setShowVolume(e.target.checked)} />Volume</label>
      <label><input type="checkbox" checked={showSmc} onChange={e => setShowSmc(e.target.checked)} />SMC zones</label>
      {levels && <label><input type="checkbox" checked={showLevels} onChange={e => setShowLevels(e.target.checked)} />Scenario levels</label>}
    </div>
    {lineForm && <form className="tc-level-form" onSubmit={e => { e.preventDefault(); addLevel(); }}><input type="number" step="any" min="0" aria-label="Level price" placeholder="Price" value={newPrice} onChange={e => setNewPrice(e.target.value)} required /><select aria-label="Level condition" value={condition} onChange={e => setCondition(e.target.value as "above" | "below")}><option value="above">Breakout above</option><option value="below">Breakdown below</option></select><button type="submit"><Plus size={15} />Add level</button></form>}
    {drafts.length > 0 && <div className="tc-drafts">{drafts.map(line => <span key={line.id}>{line.label} {formatPrice(line.price)}<button title="Remove level" aria-label={`Remove ${line.label} ${line.price}`} onClick={() => setDrafts(current => current.filter(x => x.id !== line.id))}><X size={14} /></button></span>)}</div>}
    {error && <div className="tc-error" role="alert">{error}<button onClick={() => setRefresh(x => x + 1)}>Retry</button></div>}
    {rows?.length ? <LightweightChart symbol={symbol} height={height} interval={interval} chartType={chartType}
      priceLines={priceLines} indicators={indicators} liveLtp={liveLtp} externalData={rows} theme={variant}
      showSmc={showSmc} smcAnalysis={stale ? null : analysis} onPriceLineDragEnd={onSignalPriceLineDragEnd ? handleDrag : undefined} />
      : <div className="tc-placeholder" style={{ minHeight: height }}><CandlestickChart size={28} /><span>{loading ? "Loading market candles..." : "No candles available"}</span></div>}
    {collapsibleAnalysis ? <details className="terminal-analysis"><summary>Market analysis · {stale ? "Feed delayed" : signal === "WAIT" ? "Waiting for confirmation" : signal === "BUY" ? "Long setup" : "Short setup"}</summary>{analysisPanel}</details> : analysisPanel}
  </div>;
}
