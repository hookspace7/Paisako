import { useEffect, useMemo, useState } from "react";
import { runBacktest, type BacktestResult } from "../api/strategy";

const INTERVALS = [
  { value: "day", label: "Daily" },
  { value: "60minute", label: "1 hour" },
  { value: "15minute", label: "15 min" },
  { value: "5minute", label: "5 min" },
] as const;

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function oneYearAgo() {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return isoDate(d);
}

type Props = {
  strategies: Record<string, unknown>[];
  defaultSymbol: string;
  /** When set, strategy dropdown is hidden — selection comes from discover list */
  lockedStrategyId?: string | null;
  /** Lighter chrome when embedded in discover detail pane */
  variant?: "standalone" | "embed";
};

export default function StrategyBacktestPanel({
  strategies,
  defaultSymbol,
  lockedStrategyId,
  variant = "standalone",
}: Props) {
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [strategyId, setStrategyId] = useState("");
  const [interval, setInterval] = useState<string>("day");
  const [fromDate, setFromDate] = useState(oneYearAgo);
  const [toDate, setToDate] = useState(() => isoDate(new Date()));
  const [useDateRange, setUseDateRange] = useState(true);
  const [lookbackDays, setLookbackDays] = useState(365);
  const [slippageBps, setSlippageBps] = useState(5);
  const [brokeragePct, setBrokeragePct] = useState(0.03);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [localErr, setLocalErr] = useState<string | null>(null);

  const options = useMemo(() => {
    return strategies.filter((s) => s.id != null);
  }, [strategies]);

  useEffect(() => {
    setSymbol(defaultSymbol);
  }, [defaultSymbol]);

  useEffect(() => {
    if (lockedStrategyId) {
      setStrategyId(lockedStrategyId);
      return;
    }
    if (!strategyId && options.length > 0) {
      setStrategyId(String(options[0].id));
    }
  }, [options, strategyId, lockedStrategyId]);

  const selectedStrategy = useMemo(() => {
    if (!strategyId) return null;
    return options.find((s) => String(s.id) === strategyId) ?? null;
  }, [strategyId, options]);

  const run = async () => {
    if (!selectedStrategy) {
      setLocalErr("Select a strategy");
      return;
    }
    setLocalErr(null);
    setLoading(true);
    setResult(null);
    try {
      const strat = lockedStrategyId
        ? (options.find((s) => String(s.id) === lockedStrategyId) as Record<string, unknown> | undefined)
        : selectedStrategy;
      if (!strat) {
        setLocalErr("Strategy not found");
        setLoading(false);
        return;
      }
      const payload: Parameters<typeof runBacktest>[0] = {
        symbol: symbol.trim() || defaultSymbol,
        strategy: strat,
        interval,
        slippage_bps: slippageBps,
        brokerage_pct_round_trip: brokeragePct,
      };
      if (useDateRange) {
        payload.from_date = fromDate;
        payload.to_date = toDate;
      } else {
        payload.days = lookbackDays;
      }
      const data = await runBacktest(payload);
      setResult(data);
      if (data.supported === false && data.error) {
        setLocalErr(data.error);
      }
    } catch (e: unknown) {
      const msg =
        e && typeof e === "object" && "response" in e
          ? String((e as { response?: { data?: { detail?: string } } }).response?.data?.detail ?? "")
          : e instanceof Error
            ? e.message
            : "Backtest failed";
      setLocalErr(msg || "Backtest failed");
    } finally {
      setLoading(false);
    }
  };

  const isEmbed = variant === "embed";
  const shell = isEmbed
    ? "space-y-4"
    : "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4";

  return (
    <div className={shell}>
      {isEmbed ? (
        <p className="text-xs text-slate-600 leading-relaxed">
          Choose <strong>symbol</strong>, <strong>interval</strong>, and <strong>date range</strong>. Output is{" "}
          <strong>hypothetical</strong> — modeled on historical prices with slippage/brokerage; not a forecast of live
          P&amp;L.
        </p>
      ) : (
        <div>
          <h2 className="font-semibold text-slate-900">Historical backtest</h2>
          <p className="text-xs text-slate-500 mt-1">
            Pick symbol and date range. Use <strong>daily</strong> for long windows; intraday data is limited by Kite.
            Results are a simplified equity simulation — not live execution.
          </p>
        </div>
      )}

      <div className={`grid gap-3 ${lockedStrategyId ? "sm:grid-cols-2" : "sm:grid-cols-2"}`}>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Symbol (Kite format)</label>
          <input
            className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            placeholder="NSE:NIFTY 50"
          />
        </div>
        {!lockedStrategyId && (
          <div>
            <label className="block text-xs text-slate-500 mb-1">Strategy</label>
            <select
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
              value={strategyId}
              onChange={(e) => setStrategyId(e.target.value)}
            >
              <option value="">— Select —</option>
              {options.map((s) => (
                <option key={String(s.id)} value={String(s.id)}>
                  {String(s.strategy_name ?? s.id)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className={lockedStrategyId ? "sm:col-span-2" : ""}>
          <label className="block text-xs text-slate-500 mb-1">Interval</label>
          <select
            className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white max-w-xs"
            value={interval}
            onChange={(e) => setInterval(e.target.value)}
          >
            {INTERVALS.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="radio"
            checked={useDateRange}
            onChange={() => setUseDateRange(true)}
          />
          Date range
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="radio"
            checked={!useDateRange}
            onChange={() => setUseDateRange(false)}
          />
          Last N days
        </label>
      </div>

      {useDateRange ? (
        <div className="flex flex-wrap gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">From</label>
            <input
              type="date"
              className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">To</label>
            <input
              type="date"
              className="border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <div>
          <label className="block text-xs text-slate-500 mb-1">Lookback days</label>
          <input
            type="number"
            min={7}
            max={3650}
            className="w-32 border border-slate-200 rounded-xl px-3 py-2 text-sm"
            value={lookbackDays}
            onChange={(e) => setLookbackDays(Number(e.target.value))}
          />
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs text-slate-500 mb-1">Slippage (basis points per leg)</label>
          <input
            type="number"
            min={0}
            step={1}
            className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
            value={slippageBps}
            onChange={(e) => setSlippageBps(Number(e.target.value))}
          />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Brokerage % (round-trip, split per leg)</label>
          <input
            type="number"
            min={0}
            step={0.01}
            className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
            value={brokeragePct}
            onChange={(e) => setBrokeragePct(Number(e.target.value))}
          />
        </div>
      </div>

      {localErr && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2 text-sm">{localErr}</div>
      )}

      <button
        type="button"
        disabled={loading || !(lockedStrategyId || strategyId)}
        onClick={run}
        className="btn btn-primary !py-2 text-sm"
      >
        {loading ? "Running…" : isEmbed ? "Run hypothetical backtest" : "View backtest results"}
      </button>

      {result?.supported && result.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 text-red-800 px-3 py-2 text-sm">{result.error}</div>
      )}

      {result?.supported && !result.error && (
        <div className="space-y-3 border-t border-slate-200 pt-4">
          {isEmbed && (
            <div className="rounded-lg border border-amber-200/80 bg-amber-50/90 px-3 py-2 text-[11px] text-amber-950 leading-snug">
              <strong>Hypothetical summary</strong> — past results do not predict future returns. Slippage, liquidity, and
              real execution may differ.
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-lg bg-slate-50 p-2">
              <div className="text-slate-500">Return</div>
              <div className="font-mono font-semibold text-slate-900">{result.profit_pct ?? "—"}%</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2">
              <div className="text-slate-500">Buy &amp; hold</div>
              <div className="font-mono font-semibold text-slate-900">{result.buy_and_hold_pct ?? "—"}%</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2">
              <div className="text-slate-500">Win rate</div>
              <div className="font-mono font-semibold text-slate-900">{result.win_rate_pct ?? "—"}%</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2">
              <div className="text-slate-500">Max DD</div>
              <div className="font-mono font-semibold text-rose-700">{result.max_drawdown_pct ?? "—"}%</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-xs text-slate-600">
            <span>Trades: <strong>{result.trades ?? 0}</strong></span>
            <span>Mode: <strong>{result.symbol_mode ?? "—"}</strong></span>
            <span>Bars: <strong>{result.bars ?? "—"}</strong></span>
            {result.profit_factor != null && (
              <span>
                Profit factor: <strong>{result.profit_factor}</strong>
              </span>
            )}
            <span>
              Final equity: <strong>₹{(result.final_equity ?? 0).toLocaleString("en-IN")}</strong>
            </span>
          </div>
          <p className="text-[10px] text-slate-500">{result.disclaimer}</p>
          {result.trade_log && result.trade_log.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="text-left p-2">Side</th>
                    <th className="text-left p-2">Entry</th>
                    <th className="text-left p-2">Exit</th>
                    <th className="text-right p-2">P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trade_log.map((t, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="p-2 font-mono">{t.side}</td>
                      <td className="p-2 whitespace-nowrap">{t.entry_time}</td>
                      <td className="p-2 whitespace-nowrap">{t.exit_time}</td>
                      <td className={`p-2 text-right font-mono ${t.pnl >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                        {t.pnl >= 0 ? "+" : ""}
                        {t.pnl.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {result?.supported === false && result.error && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">{result.error}</p>
      )}
    </div>
  );
}
