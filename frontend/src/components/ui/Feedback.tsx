import type { ReactNode } from "react"
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react"

const ALERT = {
  info: { cls: "border-paper/20 bg-paper-soft text-paper", Icon: Info },
  success: { cls: "border-profit/20 bg-profit-soft text-profit", Icon: CheckCircle2 },
  warn: { cls: "border-warn/20 bg-warn-soft text-warn", Icon: AlertTriangle },
  error: { cls: "border-loss/20 bg-loss-soft text-loss", Icon: XCircle },
}

export function Alert({ tone = "info", title, children, action }: { tone?: keyof typeof ALERT; title: string; children?: ReactNode; action?: ReactNode }) {
  const { cls, Icon } = ALERT[tone]
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-3 rounded-lg border px-4 py-3 ${cls}`}>
      <Icon size={16} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        {children && <div className="mt-0.5 text-xs text-ink-muted">{children}</div>}
      </div>
      {action}
    </div>
  )
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {icon && <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-canvas text-ink-muted">{icon}</div>}
      <p className="text-sm font-semibold text-ink">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-ink-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-line/70 ${className}`} aria-hidden />
}
