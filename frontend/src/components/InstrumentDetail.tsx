import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import { getInstrumentDetail } from "../api/market";
import { getInsights } from "../api/ai";
import type { InstrumentDetail as InstrumentDetailType } from "../api/market";

export default function InstrumentDetail() {
  const { symbol: rawSymbol } = useParams<{ symbol: string }>();
  const symbol = rawSymbol ? decodeURIComponent(rawSymbol) : undefined;
  const [detail, setDetail] = useState<InstrumentDetailType | null>(null);
  const [insights, setInsights] = useState<{ factors: string; trends: string; news_context: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!symbol) return;
    setLoading(true);
    setError(null);
    const load = async () => {
      try {
        const [d, i] = await Promise.all([
          getInstrumentDetail(symbol),
          getInsights(symbol).then((r) => r.insights).catch(() => null),
        ]);
        setDetail(d);
        setInsights(i);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [symbol]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin w-10 h-10 border-2 border-cyan-500 border-t-transparent rounded-full" />
      </div>
    );
  }
  if (error || !detail) {
    return (
      <div className="text-center py-20">
        <p className="text-red-400">{error || "Not found"}</p>
        <Link to="/dashboard" className="mt-4 inline-block text-cyan-400 hover:underline">Back to Dashboard</Link>
      </div>
    );
  }

  const quote = detail.quote || {};
  const ltp = quote.last_price ?? quote.ohlc?.close ?? 0;
  const ohlc = (quote.ohlc || {}) as { open?: number; high?: number; low?: number; close?: number };
  const w52h = detail.week_52_high ?? 0;
  const w52l = detail.week_52_low ?? 0;
  const pctFromHigh = w52h ? ((ltp - w52h) / w52h * 100).toFixed(2) : null;
  const pctFromLow = w52l ? ((ltp - w52l) / w52l * 100).toFixed(2) : null;
  const label = symbol?.split(":")[1] || symbol;

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">{label}</h1>
          <p className="text-slate-500 text-sm">{symbol}</p>
        </div>
        <Link
          to={`/chart/${encodeURIComponent(symbol!)}`}
          className="btn btn-primary"
        >
          View Chart
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card p-4 border-slate-700/50">
          <p className="text-xs text-slate-500 uppercase tracking-wider">LTP</p>
          <p className="text-2xl font-mono text-cyan-400 mt-1">₹{ltp.toLocaleString("en-IN")}</p>
        </div>
        <div className="card p-4 border-slate-700/50">
          <p className="text-xs text-slate-500 uppercase tracking-wider">52W High</p>
          <p className="text-xl font-mono text-white mt-1">₹{w52h ? w52h.toLocaleString("en-IN") : "—"}</p>
          {pctFromHigh && <p className="text-xs text-slate-500">{pctFromHigh}% from high</p>}
        </div>
        <div className="card p-4 border-slate-700/50">
          <p className="text-xs text-slate-500 uppercase tracking-wider">52W Low</p>
          <p className="text-xl font-mono text-white mt-1">₹{w52l ? w52l.toLocaleString("en-IN") : "—"}</p>
          {pctFromLow && <p className="text-xs text-slate-500">{pctFromLow}% from low</p>}
        </div>
        <div className="card p-4 border-slate-700/50">
          <p className="text-xs text-slate-500 uppercase tracking-wider">OHLC</p>
          <p className="text-sm font-mono text-slate-400 mt-1">
            O {ohlc.open?.toLocaleString() ?? "—"} H {ohlc.high?.toLocaleString() ?? "—"} L {ohlc.low?.toLocaleString() ?? "—"} C {ohlc.close?.toLocaleString() ?? "—"}
          </p>
        </div>
      </div>

      {insights && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="card p-6 border-slate-700/50">
            <h2 className="font-semibold text-cyan-400 mb-3">Factors Impacting Performance</h2>
            <div className="text-slate-400 text-sm whitespace-pre-wrap">{insights.factors || "—"}</div>
          </div>
          <div className="card p-6 border-slate-700/50">
            <h2 className="font-semibold text-cyan-400 mb-3">Future Trends</h2>
            <div className="text-slate-400 text-sm whitespace-pre-wrap">{insights.trends || "—"}</div>
          </div>
          <div className="card p-6 border-slate-700/50">
            <h2 className="font-semibold text-cyan-400 mb-3">Market & News Context</h2>
            <div className="text-slate-400 text-sm whitespace-pre-wrap">{insights.news_context || "—"}</div>
          </div>
        </div>
      )}
    </div>
  );
}
