import { useEffect, useState, type ReactNode } from "react"
import { ArrowDownRight, Check, SlidersHorizontal, Zap } from "lucide-react"
import { ModeBadge } from "../ui"
import useReducedMotion from "../../hooks/useReducedMotion"
import HostCard from "./HostCard"
import type { HostSummary } from "./hosts"

const STAGES = ["Host fills", "Rules checked", "Copy recorded"]

function Step({ active, done, className = "", children }: { active: boolean; done: boolean; className?: string; children: ReactNode }) {
  return (
    <div
      className={`rounded-2xl border border-white bg-white/90 p-4 shadow-card ring-1 backdrop-blur transition duration-500 ${active ? "scale-[1.02] ring-brand/40 shadow-lift" : "ring-line/50"} ${done || active ? "opacity-100" : "opacity-55"} ${className}`}
    >
      {children}
    </div>
  )
}

export default function CopyRelay({ host }: { host: HostSummary }) {
  const reduced = useReducedMotion()
  const [stage, setStage] = useState(3)

  useEffect(() => {
    if (reduced) {
      setStage(3)
      return
    }
    setStage(0)
    const id = window.setInterval(() => setStage((value) => (value + 1) % 5), 1700)
    return () => window.clearInterval(id)
  }, [reduced])

  const shown = Math.min(stage, 3)
  const firstName = host.name.split(" ")[0]

  return (
    <div className="relative">
      <div className="lp-glow pointer-events-none absolute -inset-6 rounded-[40px]" aria-hidden />
      <figure className="relative overflow-hidden rounded-[28px] border border-white bg-hero p-5 shadow-lift sm:p-7" aria-label="Example of one trade being copied to a paper account">
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/50 blur-3xl" aria-hidden />

        <HostCard host={host} className="relative w-full sm:w-[88%]" />

        <div className="relative mt-3 grid gap-3 sm:grid-cols-2 sm:pl-10">
          <span className="absolute bottom-6 left-4 top-0 hidden border-l-2 border-dashed border-brand/30 sm:block" aria-hidden />
          <Step active={shown === 1} done={shown > 1}>
            <p className="flex items-center gap-2 text-xs font-medium text-ink-muted"><Zap size={14} className="text-brand" />New fill from {firstName}</p>
            <p className="mt-2 text-sm font-semibold text-ink">Buy BTCUSD perpetual</p>
            <p className="text-xs text-ink-muted">Host size 3 contracts</p>
          </Step>
          <Step active={shown === 2} done={shown > 2}>
            <p className="flex items-center gap-2 text-xs font-medium text-ink-muted"><SlidersHorizontal size={14} className="text-brand" />Your rules</p>
            <ul className="mt-2 space-y-1 text-xs text-ink">
              <li className="flex items-center gap-1.5"><Check size={12} className="text-profit" />1 contract per fill</li>
              <li className="flex items-center gap-1.5"><Check size={12} className="text-profit" />Up to 5 copies a day</li>
            </ul>
          </Step>
        </div>

        <div className="relative mt-3 sm:ml-auto sm:w-[78%]">
          <Step active={shown === 3} done={false} className={shown === 3 ? "!opacity-100" : ""}>
            <div className="flex items-center justify-between gap-3">
              <ModeBadge mode="PAPER" />
              <ArrowDownRight size={16} className="text-brand" aria-hidden />
            </div>
            <p className="mt-2 text-sm font-semibold text-ink">Paper copy recorded</p>
            <p className="text-xs text-ink-muted">1 contract at the market quote. No real order sent.</p>
          </Step>
        </div>

        <figcaption className="relative mt-5 flex flex-wrap items-center gap-2" aria-live="polite">
          {STAGES.map((label, index) => (
            <span
              key={label}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors duration-300 ${shown >= index + 1 ? "bg-brand text-white" : "bg-white/70 text-ink-muted"}`}
            >
              {label}
            </span>
          ))}
          <span className="ml-auto text-[11px] text-ink-muted">Illustration</span>
        </figcaption>
      </figure>
    </div>
  )
}
