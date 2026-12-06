type Tab<T extends string> = { id: T; label: string; count?: number }

type Props<T extends string> = {
  tabs: Tab<T>[]
  value: T
  onChange: (id: T) => void
  label: string
}

export default function Tabs<T extends string>({ tabs, value, onChange, label }: Props<T>) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 border-b border-line">
      {tabs.map((tab) => {
        const active = tab.id === value
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
              active ? "border-brand text-ink" : "border-transparent text-ink-muted hover:text-ink"
            }`}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className={`rounded px-1.5 text-[11px] tabular-nums ${active ? "bg-brand-soft text-brand" : "bg-canvas text-ink-subtle"}`}>{tab.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
