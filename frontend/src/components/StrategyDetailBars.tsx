import type { ReactNode } from "react";
import type { Signal } from "../api/signals";
import { formatOptionSymbol, isOptionSymbol } from "../utils/formatOptionSymbol";

const MARKET_LABELS: Record<string, string> = {
  indices_wm: "Indices — weekly & monthly",
  indices_mo: "Indices — monthly focus",
  stocks: "Stocks — cash / F&O",
  delta: "Delta Exchange (preview)",
};

function StatBar({
  label,
  value,
  className = "",
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-slate-100 bg-gradient-to-br from-slate-50 to-white px-4 py-3 shadow-sm ${className}`}
    >
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <div className="mt-1.5 text-sm font-semibold text-slate-900 break-words">{value}</div>
    </div>
  );
}

export default function StrategyDetailBars({ signal }: { signal: Signal }) {
  const tradeSym = signal.trade_symbol || signal.symbol;
  const watchSym = signal.symbol;
  const tradeLabel = isOptionSymbol(tradeSym) ? formatOptionSymbol(tradeSym) : tradeSym;
  const watchLabel = isOptionSymbol(watchSym) ? formatOptionSymbol(watchSym) : watchSym;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
            signal.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
          }`}
        >
          {signal.enabled ? "Active" : "Paused"}
        </span>
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
            (signal.signal_mode || "leg") === "simple" ? "bg-violet-100 text-violet-800" : "bg-sky-100 text-sky-800"
          }`}
        >
          {(signal.signal_mode || "leg") === "simple"
            ? "Simple · alert only"
            : signal.execution_mode === "manual"
              ? "Leg · manual execute"
              : "Leg · auto execute"}
        </span>
        {signal.pending_notification ? (
          <span className="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold bg-amber-100 text-amber-900">
            Trigger pending — check banner
          </span>
        ) : null}
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
            signal.condition === "above" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
          }`}
        >
          {signal.condition === "above" ? "Breakout" : "Breakdown"}
        </span>
        <span className="text-xs text-slate-500 font-mono">ID: {signal.id}</span>
      </div>

      {(signal.strategy_type || signal.entry_time || signal.exit_time || signal.strategy_market) && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#003F5C]">
            Schedule
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {signal.strategy_market && (
              <StatBar
                label="Market segment"
                value={MARKET_LABELS[signal.strategy_market] ?? signal.strategy_market.replace(/_/g, " ")}
              />
            )}
            {signal.strategy_type && (
              <StatBar
                label="Strategy type"
                value={signal.strategy_type === "intraday" ? "Intraday" : "Positional"}
              />
            )}
            {signal.entry_time && <StatBar label="Entry (IST)" value={signal.entry_time} />}
            {signal.exit_time && <StatBar label="Exit (IST)" value={signal.exit_time} />}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-blue-600">
          Trigger
        </h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <StatBar label="Watch (chart)" value={watchLabel} />
          <StatBar
            label="Trigger price"
            value={<span className="font-mono">₹{signal.trigger_price.toLocaleString("en-IN")}</span>}
            className="border-blue-100 bg-blue-50/50"
          />
        </div>
      </section>

      {(signal.signal_mode || "leg") === "simple" ? (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-violet-600">Simple signal</h3>
          <p className="text-sm text-slate-600">
            No order is attached. When the watch symbol hits the trigger with this strategy on, you get a top-of-page
            alert on Algo Trading.
          </p>
        </section>
      ) : (
        <>
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-blue-600">Order</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              <StatBar
                label="Side"
                value={
                  <span className={signal.action === "BUY" ? "text-emerald-600" : "text-red-600"}>
                    {signal.action}
                  </span>
                }
              />
              <StatBar label="Quantity" value={signal.quantity} />
              <StatBar label="Instrument" value={tradeLabel} />
              <StatBar label="Product" value={signal.product} />
              <StatBar label="Order type" value={signal.order_type} />
              {signal.limit_price != null && (
                <StatBar
                  label="Limit price"
                  value={<span className="font-mono">₹{signal.limit_price.toLocaleString("en-IN")}</span>}
                />
              )}
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-blue-600">
              Risk & options
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {signal.stop_loss != null && (
                <StatBar
                  label="Stop loss (price)"
                  value={<span className="font-mono">₹{signal.stop_loss.toLocaleString("en-IN")}</span>}
                />
              )}
              {signal.stop_loss_amount != null && (
                <StatBar
                  label="Max loss (₹)"
                  value={<span className="font-mono">₹{signal.stop_loss_amount.toLocaleString("en-IN")}</span>}
                />
              )}
              {signal.target_profit != null && (
                <StatBar
                  label="Target profit"
                  value={<span className="font-mono">₹{signal.target_profit.toLocaleString("en-IN")}</span>}
                />
              )}
              {signal.expiry_type && <StatBar label="Expiry pref." value={signal.expiry_type} />}
            </div>
            {!signal.stop_loss &&
              !signal.stop_loss_amount &&
              !signal.target_profit &&
              !signal.expiry_type && (
                <p className="text-xs text-slate-400 mt-2">No optional risk fields set.</p>
              )}
          </section>
        </>
      )}
    </div>
  );
}
