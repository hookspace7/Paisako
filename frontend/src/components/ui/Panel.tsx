import type { ReactNode } from "react"

export const CARD = "rounded-card border border-white bg-card shadow-card ring-1 ring-line/50"

type Props = {
  title?: string
  description?: string
  actions?: ReactNode
  padded?: boolean
  className?: string
  children: ReactNode
}

export default function Panel({ title, description, actions, padded = true, className = "", children }: Props) {
  return (
    <section className={`${CARD} ${className}`}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-line/60 px-5 py-4">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-ink-muted">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? "p-5" : ""}>{children}</div>
    </section>
  )
}
