import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { searchInstruments, type SearchResult } from "../api/market";

const DEBOUNCE_MS = 300;

interface SearchBarProps {
  placeholder?: string;
  onSelect?: (key: string) => void;
  className?: string;
}

export default function SearchBar({ placeholder = "Search stocks, indices...", onSelect, className = "" }: SearchBarProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!query || query.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const list = await searchInstruments(query);
        setResults(list);
        setOpen(list.length > 0);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, []);

  const handleSelect = (r: SearchResult) => {
    const key = r.key || `${r.exchange}:${r.tradingsymbol}`;
    setQuery("");
    setResults([]);
    setOpen(false);
    if (onSelect) onSelect(key);
    else navigate(`/research/${encodeURIComponent(key)}`);
  };

  return (
    <div ref={ref} className={`relative ${className}`}>
      <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-4 py-2.5 focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-500 shadow-sm">
        <svg className="w-5 h-5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => query.length >= 2 && results.length > 0 && setOpen(true)}
          placeholder={placeholder}
          className="bg-transparent text-slate-800 placeholder-slate-400 w-64 md:w-80 outline-none"
        />
        {loading && (
          <svg className="w-4 h-4 animate-spin text-slate-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        )}
      </div>
      {open && results.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-1 z-50 rounded-xl border border-slate-200 bg-white shadow-lg max-h-64 overflow-y-auto">
          {results.map((r) => (
            <button
              key={r.key || `${r.exchange}:${r.tradingsymbol}`}
              type="button"
              onClick={() => handleSelect(r)}
              className="w-full text-left px-4 py-3 hover:bg-slate-50 border-b border-slate-100 last:border-0 transition-colors text-slate-700"
            >
              <span className="font-medium text-slate-900">{r.exchange}:{r.tradingsymbol}</span>
              {r.name && <span className="text-slate-500 text-sm ml-2">— {r.name}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
