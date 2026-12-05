import { useState } from "react";

/**
 * Product direction bullets: smarter execution + LLM / automation (not financial advice).
 */
export default function AlgoTradingIdeas({ variant = "light" }: { variant?: "light" | "dark" }) {
  const [open, setOpen] = useState(false);
  const isLight = variant === "light";

  return (
    <div
      className={`rounded-xl border text-left ${
        isLight ? "border-slate-200 bg-slate-50/80" : "border-slate-600 bg-slate-800/40"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-sm font-semibold ${
          isLight ? "text-[#003F5C]" : "text-slate-200"
        }`}
      >
        <span>Smarter trading &amp; AI ideas</span>
        <span className="text-xs font-normal opacity-80">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div
          className={`space-y-3 px-4 pb-4 text-xs leading-relaxed ${
            isLight ? "text-slate-600" : "text-slate-300"
          }`}
        >
          <section>
            <p className={`font-bold uppercase tracking-wide mb-1 ${isLight ? "text-slate-500" : "text-slate-400"}`}>
              Faster execution
            </p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>One-tap legs:</strong> pre-save size, product, and option key; when a signal fires, only confirm
                or execute (you already have manual vs auto).
              </li>
              <li>
                <strong>Basket presets:</strong> index + default weekly expiry + last used strike ladder so repeat setups
                take fewer clicks.
              </li>
              <li>
                <strong>Risk guardrails:</strong> max loss per day, cooldown after N trades, block trading outside
                entry/exit window.
              </li>
            </ul>
          </section>
          <section>
            <p className={`font-bold uppercase tracking-wide mb-1 ${isLight ? "text-slate-500" : "text-slate-400"}`}>
              LLM + structure (your stack already has /api/ai/analyze)
            </p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                Feed the model a <strong>fixed JSON snapshot</strong>: LTP, day O/H/L, nearest support/resistance from
                your levels, last N candles, and open signal definitions (breakout above X, breakdown below Y).
              </li>
              <li>
                Ask for <strong>scenario output only</strong>: e.g. &quot;breakout_if_close_above&quot;,
                &quot;breakdown_if_close_below&quot;, &quot;no_trade_zone&quot; — then your app maps that to pre-filled
                orders or banners, never raw brokerage text.
              </li>
              <li>
                Run LLM on a <strong>schedule or on bar close</strong> (not every tick) to control cost/latency; cache
                the last verdict for 1–5 minutes.
              </li>
              <li>
                <strong>Verification layer:</strong> rule engine checks LLM suggestion against hard limits (margin,
                freeze qty, session time) before showing &quot;Apply suggestion&quot;.
              </li>
            </ul>
          </section>
          <p className={`text-[10px] ${isLight ? "text-slate-400" : "text-slate-500"}`}>
            Not investment advice. Any AI suggestion should be treated as draft reasoning; you stay responsible for
            orders and compliance.
          </p>
        </div>
      )}
    </div>
  );
}
