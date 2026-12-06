import type { ReactNode } from "react"
import { BadgeCheck } from "lucide-react"
import { Avatar, Badge, Sparkline } from "../ui"
import { pct, type HostSummary } from "./hosts"

export function Marker({ n }: { n: number }) {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-semibold text-white shadow-brand" aria-hidden>
      {n}
    </span>
  )
}

function Metric({ label, value, marker }: { label: string; value: string; marker?: ReactNode }) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-ink-subtle">{marker}{label}</p>
      <p className="mt-0.5 text-[15px] font-semibold tabular-nums text-ink">{value}</p>
    </div>
  )
}

export default function HostCard({ host, markers = false, className = "" }: { host: HostSummary; markers?: boolean; className?: string }) {
  const m = (n: number) => (markers ? <Marker n={n} /> : null)
  return (
    <div className={`rounded-card border border-white bg-card p-5 shadow-card ring-1 ring-line/50 ${className}`}>
      <div className="flex items-start gap-3">
        <Avatar name={host.name} size="md" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-[15px] font-semibold text-ink">
            {host.name}
            {host.verified && <BadgeCheck size={16} className="shrink-0 text-brand" aria-label="Broker verified" />}
          </p>
          <p className="truncate text-xs text-ink-muted">@{host.handle}</p>
        </div>
        {host.sample ? <Badge tone="neutral">Example</Badge> : <Badge tone={host.freshness === "FRESH" ? "profit" : "warn"}>{host.freshness === "FRESH" ? "Fresh" : "Stale"}</Badge>}
      </div>
      <div className="mt-4 flex items-end justify-between gap-3">
        <p className="text-xs text-ink-muted">{host.style}</p>
        {host.equity.length > 1 && <Sparkline data={host.equity} width={112} height={34} />}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4">
        <Metric label="Win rate" value={pct(host.winRate, 0)} marker={m(3)} />
        <Metric label="Trades" value={host.trades == null ? "N/A" : String(Math.round(host.trades))} />
        <Metric label="Max DD" value={host.maxDrawdown == null ? "N/A" : pct(Math.abs(host.maxDrawdown))} marker={m(4)} />
      </div>
    </div>
  )
}
