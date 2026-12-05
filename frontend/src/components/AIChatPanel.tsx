import { useState, useRef, useEffect } from "react";
import { analyze } from "../api/ai";
import { searchInstruments, SearchResult } from "../api/market";
import ReactMarkdown from "react-markdown";

interface Message {
  role: "user" | "assistant";
  content: string;
}

//ai chart

export default function AIChatPanel() {
  const [symbol, setSymbol] = useState("");
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSearch = async () => {
    if (!symbol.trim()) return;
    setSearching(true);
    try {
      const results = await searchInstruments(symbol.trim());
      setSearchResults(results.slice(0, 8));
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const selectSymbol = (key: string) => {
    setSymbol(key);
    setSearchResults([]);
  };

  const handleSubmit = async () => {
    const sym = symbol.trim();
    if (!sym) return;
    const userContent = message.trim() || `Analyze ${sym} for me`;
    setMessages((prev) => [...prev, { role: "user", content: userContent }]);
    setMessage("");
    setLoading(true);
    try {
      const res = await analyze({ symbol: sym, message: message.trim() || undefined });
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: res.analysis || "No analysis returned." },
      ]);
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: `Error: ${detail || "Analysis failed."}` },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <h1 className="text-2xl font-bold text-white">AI Analysis</h1>
      <p className="text-slate-400 text-sm">
        Get AI-powered analysis of Indian market charts. Enter a symbol and optional message.
      </p>

      <div className="card flex flex-col border-slate-700/50" style={{ minHeight: 400 }}>
        <div className="flex-1 overflow-y-auto p-4 space-y-4 max-h-96">
          {messages.length === 0 && (
            <p className="text-slate-500">Example: Analyze RELIANCE for support/resistance levels</p>
          )}
          {messages.map((m, i) => (
            <div
              key={i}
              className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-xl px-3 py-2 ${
                  m.role === "user"
                    ? "bg-cyan-500/20 text-white border border-cyan-500/30"
                    : "bg-slate-800/80 text-slate-200 border border-slate-700/50"
                }`}
              >
                {m.role === "user" ? (
                  <p className="whitespace-pre-wrap">{m.content}</p>
                ) : (
                  <div className="prose prose-invert prose-slate prose-sm max-w-none prose-p:text-slate-300 prose-strong:text-white">
                    <ReactMarkdown>{m.content}</ReactMarkdown>
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex justify-start">
              <div className="bg-slate-800/80 rounded-xl px-3 py-2 text-slate-400 border border-slate-700/50">Analyzing...</div>
            </div>
          )}
          <div ref={scrollRef} />
        </div>

        <div className="p-4 border-t border-slate-700/50 space-y-2">
          <div className="relative">
            <input
              type="text"
              placeholder="Symbol (e.g. RELIANCE)"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              onBlur={() => setTimeout(() => setSearchResults([]), 200)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && handleSearch()}
              className="input-futuristic mb-2"
            />
            <button
              onClick={handleSearch}
              disabled={searching}
              className="absolute right-2 top-2 text-xs text-cyan-400 hover:underline"
            >
              Search
            </button>
            {searchResults.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1 card z-10 max-h-32 overflow-y-auto border-slate-600">
                {searchResults.map((r) => (
                  <button
                    key={r.key || `${r.exchange}:${r.tradingsymbol}`}
                    onClick={() => selectSymbol(r.key || `${r.exchange}:${r.tradingsymbol}`)}
                    className="block w-full text-left px-3 py-2 hover:bg-slate-700/50 text-sm text-slate-300"
                  >
                    {r.exchange}:{r.tradingsymbol} {r.name ? `- ${r.name}` : ""}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Optional: Ask something specific (e.g. levels, trend)"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && handleSubmit()}
              className="input-futuristic flex-1"
            />
            <button
              onClick={handleSubmit}
              disabled={loading || !symbol.trim()}
              className="btn btn-primary disabled:opacity-50"
            >
              Analyze
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
