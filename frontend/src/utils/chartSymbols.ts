/** Align with backend instrument_service.SYMBOL_ALIASES for chart vs LTP keys */

const CHART_SYMBOL_ALIASES: Record<string, string> = {
  "NSE:NIFTY": "NSE:NIFTY 50",
  "NSE:NIFTYBANK": "NSE:NIFTY BANK",
  "NSE:MIDCPNIFTY": "NSE:NIFTY MIDCAP SELECT",
};

export function normalizeChartSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  if (s.startsWith("DELTA:")) return s;
  const base = s.includes(":") ? s : `NSE:${s}`;
  return CHART_SYMBOL_ALIASES[base] ?? base;
}

/** Compare UI symbol to signal/chart symbol (handles NSE:NIFTY vs NSE:NIFTY 50). */
export function chartSymbolsEquivalent(a: string, b: string): boolean {
  const ca = normalizeChartSymbol(a).replace(/\s/g, "");
  const cb = normalizeChartSymbol(b).replace(/\s/g, "");
  return ca === cb;
}

/** Resolve LTP from WebSocket payload keys (Kite may use spaced tradingsymbol). */
export function pickLtpForSymbol(prices: Record<string, number>, symbol: string): number | undefined {
  const target = normalizeChartSymbol(symbol).replace(/\s/g, "").toUpperCase();
  for (const [k, v] of Object.entries(prices)) {
    if (v == null || Number.isNaN(v)) continue;
    const nk = normalizeChartSymbol(k).replace(/\s/g, "").toUpperCase();
    if (nk === target) return v;
  }
  return undefined;
}
