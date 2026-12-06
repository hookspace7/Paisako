import type { ReactNode } from "react"

export type BadgeTone = "neutral" | "brand" | "profit" | "loss" | "warn" | "paper" | "live"

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-canvas text-ink-muted ring-line",
  brand: "bg-brand-soft text-brand ring-brand/15",
  profit: "bg-profit-soft text-profit ring-profit/15",
  loss: "bg-loss-soft text-loss ring-loss/15",
  warn: "bg-warn-soft text-warn ring-warn/15",
  paper: "bg-paper-soft text-paper ring-paper/20",
  live: "bg-live-soft text-live ring-live/20",
}

export default function Badge({ tone = "neutral", dot, children }: { tone?: BadgeTone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[tone]}`}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  )
}

export function ModeBadge({ mode }: { mode: "PAPER" | "LIVE" }) {
  return mode === "LIVE"
    ? <Badge tone="live" dot>Live · real money</Badge>
    : <Badge tone="paper" dot>Paper · simulated</Badge>
}
