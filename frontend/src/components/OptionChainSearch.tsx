import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { searchOptionChain, type OptionChainResult } from "../api/market";
import { formatOptionSymbol } from "../utils/formatOptionSymbol";

const DEBOUNCE_MS = 150;

const INDEX_PRESETS = [
  { id: "", label: "All" },
  { id: "NIFTY", label: "Nifty" },
  { id: "BANKNIFTY", label: "Bank Nifty" },
  { id: "SENSEX50", label: "Sensex 50" },
  { id: "SENSEX", label: "Sensex" },
  { id: "FINNIFTY", label: "Fin Nifty" },
  { id: "MIDCPNIFTY", label: "Midcap Nifty" },
] as const;

const UNDERLYING_LABELS: Record<string, string> = {
  NIFTY: "Nifty",
  BANKNIFTY: "Bank Nifty",
  BANKEX: "Bank Nifty",
  SENSEX: "Sensex",
  SENSEX50: "Sensex 50",
  FINNIFTY: "Fin Nifty",
  MIDCPNIFTY: "Midcap Nifty",
};

interface OptionChainSearchProps {
  placeholder?: string;
  onSelect?: (key: string, ltp?: number) => void;
  className?: string;
  /** Use higher z-index inside modals (e.g. z-[200]) so dropdown appears above overlay */
  dropdownZClass?: string;
}

/** Group options by (index, strike) so each index has its own row in autosuggest */
function groupByIndexAndStrike(options: OptionChainResult[]): Array<{ indexLabel: string; strike: number | string; opts: OptionChainResult[] }> {
  const map = new Map<string, OptionChainResult[]>();
  for (const o of options) {
    const und = (o.name || "").toUpperCase();
    const label = (UNDERLYING_LABELS[und] ?? und) || "Option";
    const strike = o.strike ?? o.tradingsymbol;
    const key = `${label}|${strike}`;
    const list = map.get(key) ?? [];
    list.push(o);
    map.set(key, list);
  }
  return Array.from(map.entries())
    .map(([k, opts]) => {
      const [indexLabel, strikeStr] = k.split("|");
      const strike = /^\d+$/.test(strikeStr) ? parseFloat(strikeStr) : strikeStr;
      return { indexLabel, strike, opts };
    })
    .sort((a, b) => {
      const cmp = a.indexLabel.localeCompare(b.indexLabel);
      if (cmp !== 0) return cmp;
      if (typeof a.strike === "number" && typeof b.strike === "number") return a.strike - b.strike;
      return String(a.strike).localeCompare(String(b.strike));
    });
}

export default function OptionChainSearch({
  placeholder = "Search strike (e.g. 23500) or NIFTY 23500...",
  onSelect,
  className = "",
  dropdownZClass = "z-50",
}: OptionChainSearchProps) {
  const [query, setQuery] = useState("");
  const [underlying, setUnderlying] = useState("");
  const [results, setResults] = useState<OptionChainResult[]>([]);
  const [underlyingLtp, setUnderlyingLtp] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!query || query.trim().length < 1) {
      setResults([]);
      setUnderlyingLtp(null);
      setOpen(false);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const { options, underlying_ltp } = await searchOptionChain(
          query.trim(),
          underlying.trim() || undefined,
          underlying ? 30 : 60
        );
        setResults(options);
        setUnderlyingLtp(underlying_ltp ?? null);
        setOpen(options.length > 0);
      } catch {
        setResults([]);
        setUnderlyingLtp(null);
      } finally {
        setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, underlying]);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, []);

  const handleSelect = (key: string, ltp?: number) => {
    setQuery("");
    setResults([]);
    setOpen(false);
    if (onSelect) onSelect(key, ltp);
    else navigate(`/research/${encodeURIComponent(key)}`);
  };

  const grouped = groupByIndexAndStrike(results);

  return (
    <div ref={ref} className={`relative space-y-2 ${className}`}>
      <div className="flex flex-wrap gap-2 items-center mb-2">
        <span className="text-xs font-medium text-slate-500 shrink-0">Index:</span>
        {INDEX_PRESETS.map((p) => (
          <button
            key={p.id || "all"}
            type="button"
            onClick={() => setUnderlying(p.id)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
              underlying === p.id
                ? "bg-blue-500 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-4 py-2.5 focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-500 shadow-sm flex-1 min-w-[200px]">
          <svg className="w-5 h-5 text-slate-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => query.trim().length >= 1 && results.length > 0 && setOpen(true)}
            placeholder={placeholder}
            className="bg-transparent text-slate-800 placeholder-slate-400 w-full outline-none"
          />
          {loading && (
            <svg className="w-4 h-4 animate-spin text-slate-500 shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
          )}
        </div>
      </div>

      {underlyingLtp != null && (
        <p className="text-sm text-slate-600">
          Underlying LTP: <span className="font-mono font-medium text-blue-600">₹{underlyingLtp.toLocaleString("en-IN")}</span>
        </p>
      )}

      {open && results.length > 0 && (
        <div
          className={`absolute ${dropdownZClass} mt-1 rounded-xl border border-slate-200 bg-white shadow-lg max-h-80 overflow-y-auto min-w-[360px] left-0 right-0 sm:left-auto sm:right-auto`}
        >
          {grouped.map(({ indexLabel, strike, opts }) => {
            const ce = opts.find((o) => o.instrument_type === "CE");
            const pe = opts.find((o) => o.instrument_type === "PE");
            const moneyness = ce?.moneyness ?? pe?.moneyness;
            const rowKey = `${indexLabel}-${strike}`;
            return (
              <div
                key={rowKey}
                className="flex items-center justify-between px-4 py-2.5 hover:bg-slate-50 border-b border-slate-100 last:border-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-medium text-slate-500 shrink-0 w-20">{indexLabel}</span>
                  <span className="font-mono font-semibold text-slate-900">{typeof strike === "number" ? strike.toLocaleString("en-IN") : strike}</span>
                  {moneyness && (
                    <span
                      className={`text-xs px-1.5 py-0.5 rounded shrink-0 ${
                        moneyness === "ITM"
                          ? "bg-emerald-100 text-emerald-700"
                          : moneyness === "ATM"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {moneyness}
                    </span>
                  )}
                </div>
                <div className="flex gap-4 shrink-0">
                  {ce && (
                    <button
                      type="button"
                      onClick={() => handleSelect(ce.key, ce.ltp)}
                      className="text-left hover:bg-blue-50 -mx-1 px-1 rounded"
                      title={formatOptionSymbol(ce.key)}
                    >
                      <span className="text-xs text-slate-500">CE</span>
                      <span className="block font-mono text-sm text-blue-600">
                        {ce.ltp != null ? `₹${ce.ltp.toLocaleString("en-IN")}` : "—"}
                      </span>
                    </button>
                  )}
                  {pe && (
                    <button
                      type="button"
                      onClick={() => handleSelect(pe.key, pe.ltp)}
                      className="text-left hover:bg-orange-50 -mx-1 px-1 rounded"
                      title={formatOptionSymbol(pe.key)}
                    >
                      <span className="text-xs text-slate-500">PE</span>
                      <span className="block font-mono text-sm text-orange-600">
                        {pe.ltp != null ? `₹${pe.ltp.toLocaleString("en-IN")}` : "—"}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
