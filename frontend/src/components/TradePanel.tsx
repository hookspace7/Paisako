import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { placeOrder, getOrders, getTrades, cancelOrder, Order, type PlaceOrderRequest } from "../api/orders";
import { searchInstruments, getQuote, SearchResult, type Quote } from "../api/market";
import OptionChainSearch from "./OptionChainSearch";
import { formatOptionSymbol, isOptionSymbol } from "../utils/formatOptionSymbol";

function fmtInr(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function money(v: number | null | undefined, currency?: string) {
  const code = currency?.toUpperCase();
  const prefix = !code || code === "INR" ? "₹" : ["USD", "USDC", "USDT"].includes(code) ? "$" : `${code} `;
  return `${prefix}${fmtInr(v)}`;
}

export default function TradePanel() {
  const [symbol, setSymbol] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [transactionType, setTransactionType] = useState<"BUY" | "SELL">("BUY");
  const [product, setProduct] = useState<"MIS" | "CNC">("MIS");
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT">("MARKET");
  const [price, setPrice] = useState("");
  const [triggerPrice] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const loadOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const [orderData, tradeData] = await Promise.all([
        getOrders().catch(() => []),
        getTrades().catch(() => []),
      ]);
      const tradeIds = new Set(orderData.map((order) => order.order_id));
      setOrders([...orderData, ...tradeData.filter((trade) => !tradeIds.has(trade.order_id))]);
    } catch {
      setOrders([]);
    } finally {
      setOrdersLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const fetchQuote = useCallback(async (sym: string) => {
    if (!sym.trim()) {
      setQuote(null);
      return;
    }
    setQuoteLoading(true);
    try {
      const q = await getQuote(sym.trim());
      setQuote(q);
    } catch {
      setQuote(null);
    } finally {
      setQuoteLoading(false);
    }
  }, []);

  useEffect(() => {
    const sym = symbol.trim();
    if (!sym) {
      setQuote(null);
      return;
    }
    void fetchQuote(sym);
    const id = window.setInterval(() => void fetchQuote(sym), 20_000);
    return () => window.clearInterval(id);
  }, [symbol, fetchQuote]);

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

  const selectSymbol = (key: string, ltp?: number) => {
    setSymbol(key);
    setSearchResults([]);
    if (orderType === "LIMIT" && ltp != null) setPrice(String(ltp));
  };

  useEffect(() => {
    if (orderType !== "LIMIT" || !symbol.trim()) return;
    let cancelled = false;
    getQuote(symbol.trim())
      .then((q) => {
        const lp = q?.last_price;
        if (!cancelled && lp != null && price === "") setPrice(String(lp));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [orderType, symbol]);

  const handlePlaceOrder = async () => {
    if (!symbol.trim()) {
      setMessage("Choose an instrument to trade");
      return;
    }
    if (quantity < 1) {
      setMessage("Quantity must be at least 1");
      return;
    }
    if (orderType === "LIMIT" && (!price || parseFloat(price) <= 0)) {
      setMessage("Enter a valid limit price");
      return;
    }
    setLoading(true);
    setMessage("");
    try {
      const body: PlaceOrderRequest = {
        symbol: symbol.trim(),
        transaction_type: transactionType,
        quantity,
        product,
        order_type: orderType,
      };
      if (orderType === "LIMIT" && price) body.price = parseFloat(price);
      if (triggerPrice) body.trigger_price = parseFloat(triggerPrice);
      await placeOrder(body);
      setMessage("Order placed successfully.");
      await loadOrders();
      void fetchQuote(symbol.trim());
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setMessage(typeof detail === "string" ? detail : "Order could not be placed.");
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async (orderId: string) => {
    try {
      await cancelOrder(orderId);
      await loadOrders();
    } catch {
      /* ignore */
    }
  };

  const openOrders = orders.filter((o) => ["OPEN", "TRIGGER PENDING", "PENDING"].includes(o.status));
  const completedOrders = orders.filter((o) => ["COMPLETE", "CANCELLED", "REJECTED"].includes(o.status));

  const displayKey = symbol.trim();
  const displayLabel =
    displayKey && isOptionSymbol(displayKey) ? formatOptionSymbol(displayKey) : displayKey || "—";

  const ltp = quote?.last_price;
  const quoteCurrency = quote?.currency;
  const o = quote?.ohlc;
  const change =
    o?.close != null && ltp != null && Number.isFinite(o.close) && Number.isFinite(ltp) ? ltp - o.close : null;
  const changePct =
    o?.close != null && ltp != null && o.close !== 0 ? ((ltp - o.close) / o.close) * 100 : null;

  const notional =
    ltp != null && Number.isFinite(ltp) && quantity > 0 ? ltp * quantity : null;

  const vol =
    typeof quote?.volume === "number"
      ? quote.volume
      : typeof (quote as { volume_traded?: number })?.volume_traded === "number"
        ? (quote as { volume_traded: number }).volume_traded
        : null;

  const researchHref = displayKey ? `/research/${encodeURIComponent(displayKey)}` : null;

  const statusStyle = (s: string) => {
    const u = s.toUpperCase();
    if (u === "COMPLETE") return "bg-emerald-100 text-emerald-800";
    if (u === "OPEN" || u === "TRIGGER PENDING" || u === "PENDING") return "bg-amber-100 text-amber-900";
    if (u === "REJECTED") return "bg-red-100 text-red-800";
    if (u === "CANCELLED") return "bg-slate-200 text-slate-700";
    return "bg-slate-100 text-slate-700";
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-10">
      {/* Page header */}
      <div className="rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-slate-50/80 to-blue-50/40 px-5 py-6 shadow-sm sm:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">Trade</h1>
            <p className="mt-2 text-sm text-slate-600 max-w-xl leading-relaxed">
              Search an instrument, review live quote and day range, then place a market or limit order. Open orders
              can be cancelled here; completed trades show average fill price.
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-500">
              <span className="rounded-full bg-white border border-slate-200 px-2.5 py-1 font-medium text-slate-600">
                MIS = intraday
              </span>
              <span className="rounded-full bg-white border border-slate-200 px-2.5 py-1 font-medium text-slate-600">
                CNC = delivery
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadOrders()}
            disabled={ordersLoading}
            className="shrink-0 inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50"
          >
            <svg className={`w-4 h-4 ${ordersLoading ? "animate-spin" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            {ordersLoading ? "Refreshing…" : "Refresh orders"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5 lg:gap-8">
        {/* Order ticket + quote */}
        <div className="lg:col-span-3 space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Instrument</h2>
            <div className="relative mt-3">
              <input
                type="text"
                placeholder="Search BTCUSD, ETHUSD, XAUTUSD…"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                onBlur={() => setTimeout(() => setSearchResults([]), 200)}
                onKeyDown={(e) => e.key === "Enter" && void handleSearch()}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3 pr-24 text-slate-900 placeholder:text-slate-400 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <button
                type="button"
                onClick={() => void handleSearch()}
                disabled={searching}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg bg-blue-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-600 disabled:opacity-50"
              >
                {searching ? "…" : "Search"}
              </button>
              {searchResults.length > 0 && (
                <div className="absolute top-full left-0 right-0 z-20 mt-1 max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                  {searchResults.map((r) => {
                    const key = r.key || `${r.exchange}:${r.tradingsymbol}`;
                    const label = isOptionSymbol(key) ? formatOptionSymbol(key) : `${r.exchange}:${r.tradingsymbol}`;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => selectSymbol(key)}
                        className="block w-full border-b border-slate-50 px-4 py-2.5 text-left text-sm text-slate-800 last:border-0 hover:bg-blue-50/80"
                      >
                        <span className="font-medium">{label}</span>
                        {r.name && !isOptionSymbol(key) ? (
                          <span className="block text-xs text-slate-500">{r.name}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="mt-4 rounded-xl border border-dashed border-blue-200/80 bg-blue-50/40 p-4">
              <p className="text-xs font-semibold text-blue-900/80">Option chain</p>
              <p className="text-[11px] text-slate-600 mt-1 mb-2">Pick a strike — limit price can pre-fill from LTP.</p>
              <OptionChainSearch
                placeholder="Strike e.g. 23500"
                onSelect={(key, ltp) => selectSymbol(key, ltp)}
                dropdownZClass="z-20"
              />
            </div>

            {/* Live quote card */}
            <div className="mt-5 rounded-2xl border border-slate-100 bg-gradient-to-br from-slate-50 to-white p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Live quote</p>
                  <p className="mt-1 font-mono text-sm font-semibold text-slate-800 break-all">{displayLabel}</p>
                </div>
                {researchHref ? (
                  <Link
                    to={researchHref}
                    className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-600 hover:bg-blue-50"
                  >
                    Research →
                  </Link>
                ) : null}
              </div>
              {!displayKey ? (
                <p className="mt-4 text-sm text-slate-500">Select an instrument to load LTP, day range, and volume.</p>
              ) : quoteLoading && !quote ? (
                <div className="mt-4 flex items-center gap-2 text-sm text-slate-500">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
                  Loading quote…
                </div>
              ) : !quote?.last_price && !o ? (
                <p className="mt-4 text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                  No quote data for this symbol. Check the symbol or try again after market opens.
                </p>
              ) : (
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <p className="text-[10px] font-bold uppercase text-slate-500">LTP</p>
                    <p className="text-2xl font-bold tabular-nums text-slate-900">{money(ltp, quoteCurrency)}</p>
                    {change != null && Number.isFinite(change) ? (
                      <p className={`text-sm font-semibold tabular-nums ${change >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                        {change >= 0 ? "+" : ""}
                        {fmtInr(change)}
                        {changePct != null ? ` (${changePct >= 0 ? "+" : ""}${fmtInr(changePct)}%)` : ""}{" "}
                        <span className="text-xs font-normal text-slate-500">vs prev close</span>
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Open</p>
                    <p className="text-sm font-semibold tabular-nums text-slate-800">{money(o?.open, quoteCurrency)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Day high</p>
                    <p className="text-sm font-semibold tabular-nums text-slate-800">{money(o?.high, quoteCurrency)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Day low</p>
                    <p className="text-sm font-semibold tabular-nums text-slate-800">{money(o?.low, quoteCurrency)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Prev close</p>
                    <p className="text-sm font-semibold tabular-nums text-slate-800">{money(o?.close, quoteCurrency)}</p>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <p className="text-[10px] font-bold uppercase text-slate-500">Volume</p>
                    <p className="text-sm font-semibold tabular-nums text-slate-800">
                      {vol != null ? vol.toLocaleString("en-IN") : "—"}
                    </p>
                  </div>
                </div>
              )}
              {notional != null ? (
                <p className="mt-3 text-xs text-slate-600 border-t border-slate-100 pt-3">
                  <span className="font-semibold text-slate-700">Approx. notional</span> (LTP × qty): {money(notional, quoteCurrency)} — for sizing only, not margin.
                </p>
              ) : null}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Order ticket</h2>

            <div className="mt-4 grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100">
              <button
                type="button"
                onClick={() => setTransactionType("BUY")}
                className={`rounded-lg py-3 text-sm font-bold transition-all ${
                  transactionType === "BUY"
                    ? "bg-emerald-500 text-white shadow-md shadow-emerald-500/25"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Buy
              </button>
              <button
                type="button"
                onClick={() => setTransactionType("SELL")}
                className={`rounded-lg py-3 text-sm font-bold transition-all ${
                  transactionType === "SELL"
                    ? "bg-red-500 text-white shadow-md shadow-red-500/20"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Sell
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">Quantity</label>
                <input
                  type="number"
                  min={1}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-slate-900 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">Product</label>
                <select
                  value={product}
                  onChange={(e) => setProduct(e.target.value as "MIS" | "CNC")}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-slate-900 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="MIS">MIS — Intraday</option>
                  <option value="CNC">CNC — Delivery</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">Order type</label>
                <select
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value as "MARKET" | "LIMIT")}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-slate-900 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="MARKET">Market</option>
                  <option value="LIMIT">Limit</option>
                </select>
              </div>
              {orderType === "LIMIT" ? (
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                    Limit price
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      step="0.05"
                      placeholder="Price"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-slate-900 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />
                    {ltp != null ? (
                      <button
                        type="button"
                        onClick={() => setPrice(String(ltp))}
                        className="shrink-0 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        LTP
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            {message ? (
              <p
                className={`mt-4 rounded-xl px-3 py-2 text-sm ${
                  message.includes("success") ? "bg-emerald-50 text-emerald-800 border border-emerald-100" : "bg-red-50 text-red-800 border border-red-100"
                }`}
              >
                {message}
              </p>
            ) : null}

            <button
              type="button"
              onClick={() => void handlePlaceOrder()}
              disabled={loading}
              className={`mt-5 w-full rounded-xl py-4 text-base font-bold text-white shadow-lg transition-all disabled:opacity-50 ${
                transactionType === "BUY"
                  ? "bg-emerald-500 hover:bg-emerald-600 shadow-emerald-500/20"
                  : "bg-red-500 hover:bg-red-600 shadow-red-500/20"
              }`}
            >
              {loading ? "Placing order…" : `${transactionType} ${displayKey ? displayLabel.slice(0, 32) + (displayLabel.length > 32 ? "…" : "") : "—"}`}
            </button>
          </div>
        </div>

        {/* Orders column */}
        <div className="lg:col-span-2 space-y-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 h-fit lg:sticky lg:top-24">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">Orders</h2>
              <span className="text-xs font-medium text-slate-400">{orders.length} total</span>
            </div>

            {ordersLoading && orders.length === 0 ? (
              <div className="flex justify-center py-16 text-slate-500">
                <span className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
              </div>
            ) : orders.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-4 py-10 text-center">
                <p className="font-medium text-slate-700">No orders loaded</p>
                <p className="mt-1 text-xs text-slate-500">Place a trade or tap refresh to load today’s activity.</p>
              </div>
            ) : (
              <div className="mt-5 space-y-6 max-h-[min(70vh,560px)] overflow-y-auto pr-1 -mr-1">
                <section>
                  <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">
                    Open · {openOrders.length}
                  </h3>
                  {openOrders.length === 0 ? (
                    <p className="text-sm text-slate-500 py-2">No open orders.</p>
                  ) : (
                    <ul className="space-y-2">
                      {openOrders.map((o) => {
                        const sym = `${o.exchange}:${o.tradingsymbol}`;
                        const lbl = isOptionSymbol(sym) ? formatOptionSymbol(sym) : o.tradingsymbol;
                        return (
                          <li
                            key={o.order_id}
                            className="rounded-xl border border-amber-100 bg-amber-50/50 p-3 text-sm"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <span
                                  className={`font-bold ${o.transaction_type === "BUY" ? "text-emerald-700" : "text-red-700"}`}
                                >
                                  {o.transaction_type}
                                </span>
                                <span className="text-slate-800 font-medium"> {lbl}</span>
                                <p className="text-xs text-slate-600 mt-0.5">
                                  Qty {o.quantity} · {o.order_type} · {o.product}
                                </p>
                              </div>
                              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusStyle(o.status)}`}>
                                {o.status}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCancel(o.order_id)}
                              className="mt-2 text-xs font-semibold text-red-600 hover:underline"
                            >
                              Cancel order
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section>
                  <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">
                    Recent · last 12
                  </h3>
                  {completedOrders.length === 0 ? (
                    <p className="text-sm text-slate-500 py-2">No completed trades in this list.</p>
                  ) : (
                    <ul className="space-y-2">
                      {completedOrders.slice(0, 12).map((o) => {
                        const sym = `${o.exchange}:${o.tradingsymbol}`;
                        const lbl = isOptionSymbol(sym) ? formatOptionSymbol(sym) : o.tradingsymbol;
                        return (
                          <li
                            key={o.order_id}
                            className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-sm"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <span
                                  className={`font-bold ${o.transaction_type === "BUY" ? "text-emerald-700" : "text-red-700"}`}
                                >
                                  {o.transaction_type}
                                </span>
                                <span className="text-slate-800 font-medium"> {lbl}</span>
                                <p className="text-xs text-slate-600 mt-0.5">
                                  Filled {(o.filled_quantity ?? o.quantity) as number} · Avg {money(o.average_price, o.currency)}
                                </p>
                              </div>
                              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusStyle(o.status)}`}>
                                {o.status}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-blue-100 bg-blue-50/60 px-4 py-3 text-xs text-slate-700">
            <p className="font-semibold text-blue-900">Tip</p>
            <p className="mt-1 leading-relaxed">
              For bracket or algo-style trades, use <Link to="/signals" className="font-semibold text-blue-700 underline">Algo Signals</Link>{" "}
              after you&apos;re comfortable with plain orders here.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
