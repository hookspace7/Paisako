import { useEffect, useState } from "react"
import { FlaskConical, Landmark, Minus, Plus, Search, SlidersHorizontal, TriangleAlert, type LucideIcon } from "lucide-react"
import { Avatar, ModeBadge } from "../ui"
import useReducedMotion from "../../hooks/useReducedMotion"
import { pct, type HostSummary } from "./hosts"

const STEPS: Array<{ icon: LucideIcon; title: string; body: string }> = [
  { icon: Search, title: "Find a host", body: "Filter by market and risk. Every profile shows where its numbers come from." },
  { icon: FlaskConical, title: "Practise on paper", body: "Follow without a broker. New fills are simulated with virtual capital." },
  { icon: SlidersHorizontal, title: "Set your rules", body: "Size, daily limit, price tolerance and approval mode, set per host." },
  { icon: Landmark, title: "Go live when ready", body: "Connect your own Delta account and switch a host to Live." },
]

const PAPER_ROWS = [
  { symbol: "BTCUSD", side: "Long", qty: 1, pnl: 12.4 },
  { symbol: "ETHUSD", side: "Short", qty: 2, pnl: -4.1 },
  { symbol: "SOLUSD", side: "Long", qty: 1, pnl: 2.85 },
]

function Choice<T extends string | number>({ label, options, value, onChange, format }: { label: string; options: T[]; value: T; onChange: (value: T) => void; format: (value: T) => string }) {
  return (
    <div>
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <div className="mt-1.5 inline-flex rounded-full bg-canvas p-1 ring-1 ring-line" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            onClick={() => onChange(option)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${option === value ? "bg-white text-brand shadow-card" : "text-ink-muted hover:text-ink"}`}
          >
            {format(option)}
          </button>
        ))}
      </div>
    </div>
  )
}

function RulesPreview() {
  const [size, setSize] = useState(1)
  const [limit, setLimit] = useState(5)
  const [slip, setSlip] = useState(0.5)
  const [approval, setApproval] = useState<"Manual" | "Automatic">("Manual")
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-medium text-ink-muted">Contracts per copied fill</p>
        <div className="mt-1.5 inline-flex items-center gap-3 rounded-full bg-canvas p-1 ring-1 ring-line">
          <button type="button" aria-label="Fewer contracts" onClick={() => setSize((v) => Math.max(1, v - 1))} className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-ink shadow-card active:scale-95"><Minus size={14} /></button>
          <span className="w-5 text-center text-sm font-semibold tabular-nums text-ink" aria-live="polite">{size}</span>
          <button type="button" aria-label="More contracts" onClick={() => setSize((v) => Math.min(10, v + 1))} className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-ink shadow-card active:scale-95"><Plus size={14} /></button>
        </div>
      </div>
      <div className="flex flex-wrap gap-4">
        <Choice label="Daily limit" options={[3, 5, 10]} value={limit} onChange={setLimit} format={(v) => `${v} a day`} />
        <Choice label="Price tolerance" options={[0.25, 0.5, 1]} value={slip} onChange={setSlip} format={(v) => `${v}%`} />
      </div>
      <Choice<"Manual" | "Automatic"> label="Approval" options={["Manual", "Automatic"]} value={approval} onChange={setApproval} format={(v) => v} />
      <p className="rounded-xl bg-brand-soft px-3 py-2.5 text-xs leading-relaxed text-ink">
        Each new fill copies <b>{size} contract{size > 1 ? "s" : ""}</b>, up to <b>{limit} a day</b>, with a limit price within <b>{slip}%</b> of the signal.{" "}
        {approval === "Manual" ? "You approve each one first." : "No approval step."}
      </p>
    </div>
  )
}

function LivePreview() {
  const [mode, setMode] = useState<"PAPER" | "LIVE">("PAPER")
  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-full bg-canvas p-1 ring-1 ring-line" role="group" aria-label="Copy mode">
        {(["PAPER", "LIVE"] as const).map((value) => (
          <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${mode === value ? value === "LIVE" ? "bg-live text-white" : "bg-white text-brand shadow-card" : "text-ink-muted"}`}>
            {value === "PAPER" ? "Paper" : "Live"}
          </button>
        ))}
      </div>
      <div><ModeBadge mode={mode} /></div>
      {mode === "LIVE" ? (
        <p className="flex gap-2.5 rounded-xl bg-live-soft px-3 py-2.5 text-xs leading-relaxed text-live">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
          Real orders go to your Delta account. They may fill partially, expire or fail, and you can lose capital.
        </p>
      ) : (
        <p className="rounded-xl bg-paper-soft px-3 py-2.5 text-xs leading-relaxed text-paper">
          Simulated at a market quote. Fees and funding are not included, so live results can differ.
        </p>
      )}
      <p className="text-xs text-ink-muted">Live needs your own connected Delta account. Each host has its own mode.</p>
    </div>
  )
}

export default function Journey({ hosts }: { hosts: HostSummary[] }) {
  const reduced = useReducedMotion()
  const [active, setActive] = useState(0)
  const [manual, setManual] = useState(false)

  useEffect(() => {
    if (reduced || manual) return
    const id = window.setInterval(() => setActive((value) => (value + 1) % STEPS.length), 5200)
    return () => window.clearInterval(id)
  }, [reduced, manual])

  const PanelIcon = STEPS[active].icon

  const choose = (index: number) => {
    setManual(true)
    setActive(index)
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-10">
      <ol className="space-y-2" role="tablist" aria-label="Copy trading steps">
        {STEPS.map(({ icon: Icon, title, body }, index) => {
          const on = index === active
          return (
            <li key={title}>
              <button
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls="journey-panel"
                onClick={() => choose(index)}
                className={`group relative flex w-full items-start gap-4 overflow-hidden rounded-2xl px-4 py-4 text-left transition ${on ? "bg-white shadow-card ring-1 ring-line/60" : "hover:bg-white/60"}`}
              >
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${on ? "bg-brand text-white shadow-brand" : "bg-white text-ink-muted ring-1 ring-line"}`}>
                  <Icon size={18} />
                </span>
                <span>
                  <span className={`block text-[15px] font-semibold ${on ? "text-ink" : "text-ink-muted"}`}>{title}</span>
                  <span className="mt-0.5 block text-sm leading-relaxed text-ink-muted">{body}</span>
                </span>
                {on && !manual && !reduced && <span key={active} className="lp-progress absolute bottom-0 left-0 h-0.5 bg-brand" aria-hidden />}
              </button>
            </li>
          )
        })}
      </ol>

      <div id="journey-panel" role="tabpanel" className="relative flex min-h-[400px] flex-col overflow-hidden rounded-card border border-white bg-tint-blue p-5 shadow-card ring-1 ring-line/50 sm:p-7">
        <div className="pointer-events-none absolute -bottom-24 -right-24 h-64 w-64 rounded-full bg-brand/10 blur-3xl" aria-hidden />
        <div className="relative mb-5 flex items-center gap-3 border-b border-line/70 pb-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand"><PanelIcon size={16} /></span>
          <p className="text-sm font-semibold text-ink">{STEPS[active].title}</p>
          {active >= 2 && <span className="ml-auto rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-brand ring-1 ring-brand/20">Try it</span>}
        </div>
        <div key={active} className="lp-fade relative flex flex-1 flex-col justify-center">
          {active === 0 && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {["Crypto", "Medium risk", "Broker verified"].map((chip) => (
                  <span key={chip} className="rounded-full bg-white px-3 py-1 text-xs font-medium text-ink shadow-card ring-1 ring-line/60">{chip}</span>
                ))}
              </div>
              <ul className="space-y-2">
                {hosts.slice(0, 3).map((host) => (
                  <li key={host.handle} className="flex items-center gap-3 rounded-xl bg-white/90 px-3 py-2.5 ring-1 ring-line/60">
                    <Avatar name={host.name} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{host.name}</span>
                      <span className="block truncate text-xs text-ink-muted">{host.style}</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-sm font-semibold tabular-nums text-ink">{host.winRate == null ? "New" : pct(host.winRate, 0)}</span>
                      <span className="block text-[11px] text-ink-subtle">{host.winRate == null ? "no trades yet" : "win rate"}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {hosts.every((host) => host.sample) && <p className="text-[11px] text-ink-subtle">Example hosts</p>}
            </div>
          )}
          {active === 1 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <ModeBadge mode="PAPER" />
                <span className="text-[11px] text-ink-subtle">Example record</span>
              </div>
              <ul className="divide-y divide-line rounded-xl bg-white/90 ring-1 ring-line/60">
                {PAPER_ROWS.map((row) => (
                  <li key={row.symbol} className="flex items-center gap-3 px-4 py-3 text-sm">
                    <span className="w-20 font-semibold text-ink">{row.symbol}</span>
                    <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${row.side === "Long" ? "bg-profit-soft text-profit" : "bg-loss-soft text-loss"}`}>{row.side}</span>
                    <span className="text-xs text-ink-muted">{row.qty} contract{row.qty > 1 ? "s" : ""}</span>
                    <span className={`ml-auto font-semibold tabular-nums ${row.pnl >= 0 ? "text-profit" : "text-loss"}`}>{row.pnl >= 0 ? "+" : "\u2212"}${Math.abs(row.pnl).toFixed(2)}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs leading-relaxed text-ink-muted">Practise until you understand how a host trades, with nothing at stake.</p>
            </div>
          )}
          {active === 2 && <RulesPreview />}
          {active === 3 && <LivePreview />}
        </div>
      </div>
    </div>
  )
}
