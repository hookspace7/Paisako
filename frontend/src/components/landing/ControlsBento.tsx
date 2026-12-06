import { useState } from "react"
import { CirclePause, CirclePlay, FileCheck2, Minus, Plus, Settings2, ShieldCheck } from "lucide-react"
import Reveal from "./Reveal"

const CELL = "relative overflow-hidden rounded-card border border-white p-6 shadow-card ring-1 ring-line/50"

function CellHead({ icon: Icon, title, body, chip }: { icon: typeof Settings2; title: string; body: string; chip: string }) {
  return (
    <>
      <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${chip}`}><Icon size={18} /></span>
      <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-[46ch] text-sm leading-relaxed text-ink-muted">{body}</p>
    </>
  )
}

function SizeDemo() {
  const [size, setSize] = useState(2)
  const [limit, setLimit] = useState(5)
  const used = Math.min(3, limit)
  return (
    <div className="mt-6 grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl bg-white/90 p-4 ring-1 ring-line/60">
        <p className="text-xs font-medium text-ink-muted">Contracts per fill</p>
        <div className="mt-2 flex items-center gap-3">
          <button type="button" aria-label="Fewer contracts" onClick={() => setSize((v) => Math.max(1, v - 1))} className="flex h-8 w-8 items-center justify-center rounded-full bg-canvas text-ink ring-1 ring-line active:scale-95"><Minus size={14} /></button>
          <span className="w-8 text-center text-2xl font-semibold tabular-nums text-ink" aria-live="polite">{size}</span>
          <button type="button" aria-label="More contracts" onClick={() => setSize((v) => Math.min(20, v + 1))} className="flex h-8 w-8 items-center justify-center rounded-full bg-canvas text-ink ring-1 ring-line active:scale-95"><Plus size={14} /></button>
        </div>
      </div>
      <div className="rounded-2xl bg-white/90 p-4 ring-1 ring-line/60">
        <p className="text-xs font-medium text-ink-muted">Daily order limit</p>
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {Array.from({ length: limit }, (_, i) => (
            <span key={i} className={`h-6 flex-1 rounded-md transition-colors ${i < used ? "bg-brand" : "bg-brand-tint"}`} />
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between">
          <span className="text-xs text-ink-muted">{used} of {limit} used today</span>
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} aria-label="Daily order limit" className="rounded-lg border border-line bg-white px-2 py-1 text-xs text-ink">
            {[3, 5, 8].map((v) => <option key={v} value={v}>{v} a day</option>)}
          </select>
        </div>
      </div>
    </div>
  )
}

function PriceBand() {
  return (
    <div className="mt-6 rounded-2xl bg-white/90 p-4 ring-1 ring-line/60" aria-hidden>
      <div className="relative h-16">
        <div className="absolute inset-x-0 top-1/2 h-8 -translate-y-1/2 rounded-lg bg-violet-100/80" />
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 border-t border-dashed border-violet-400" />
        <span className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-violet-500 ring-4 ring-violet-200" />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-ink-muted">
        <span>Signal price</span>
        <span>Your limit, within 0.5%</span>
      </div>
    </div>
  )
}

function PauseToggle() {
  const [paused, setPaused] = useState(false)
  return (
    <button
      type="button"
      onClick={() => setPaused((v) => !v)}
      aria-pressed={paused}
      className={`mt-6 inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition active:scale-[0.98] ${paused ? "bg-warn text-white" : "bg-white text-ink shadow-card ring-1 ring-line"}`}
    >
      {paused ? <CirclePlay size={16} /> : <CirclePause size={16} />}
      {paused ? "Copying paused" : "Pause copying"}
    </button>
  )
}

const STATUSES = [
  { label: "Queued", tone: "bg-white text-ink-muted ring-1 ring-line" },
  { label: "Submitted", tone: "bg-brand-soft text-brand" },
  { label: "Partly filled", tone: "bg-warn-soft text-warn" },
  { label: "Filled", tone: "bg-profit-soft text-profit" },
]

export default function ControlsBento() {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Reveal className={`${CELL} bg-tint-blue md:col-span-2`}>
        <CellHead icon={Settings2} chip="bg-brand text-white shadow-brand" title="Set your order size" body="Choose how many contracts each copied fill uses, and cap how many copies can happen in a day." />
        <SizeDemo />
      </Reveal>
      <Reveal delay={80} className={`${CELL} bg-tint-violet`}>
        <CellHead icon={ShieldCheck} chip="bg-violet-100 text-violet-600" title="Bound the entry price" body="Live copies use a limit price from your tolerance. A fill is not guaranteed." />
        <PriceBand />
      </Reveal>
      <Reveal className={`${CELL} bg-tint-amber`}>
        <CellHead icon={CirclePause} chip="bg-amber-100 text-amber-700" title="Pause new copies" body="Stop new copies and skip pending signals. Open positions and sent orders stay as they are." />
        <PauseToggle />
      </Reveal>
      <Reveal delay={80} className={`${CELL} bg-tint-green md:col-span-2`}>
        <CellHead icon={FileCheck2} chip="bg-emerald-100 text-emerald-700" title="Review each outcome" body="Every copy shows its status and the broker-confirmed fill. A submitted order is not the same as an executed one." />
        <ol className="mt-6 flex flex-wrap items-center gap-2" aria-label="Example order statuses">
          {STATUSES.map((status, index) => (
            <li key={status.label} className="flex items-center gap-2">
              <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${status.tone}`}>{status.label}</span>
              {index < STATUSES.length - 1 && <span className="h-px w-5 bg-line-strong" aria-hidden />}
            </li>
          ))}
        </ol>
      </Reveal>
    </div>
  )
}
