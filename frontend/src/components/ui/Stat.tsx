import type { ReactNode } from "react"

const TONE = { profit: "text-profit", loss: "text-loss", neutral: "text-ink" }

type Props = {
  label: string
  value: ReactNode
  tone?: keyof typeof TONE
  hint?: ReactNode
}

export default function Stat({ label, value, tone = "neutral", hint }: Props) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className={`mt-1 truncate text-xl font-semibold tabular-nums tracking-tight ${TONE[tone]}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-subtle">{hint}</p>}
    </div>
  )
}
