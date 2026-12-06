import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react"

const CONTROL = "h-10 w-full rounded-lg border border-line bg-panel px-3 text-sm text-ink placeholder:text-ink-subtle transition-colors hover:border-line-strong focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-canvas disabled:text-ink-subtle"

type FieldProps = { label: string; hint?: ReactNode; error?: string; suffix?: ReactNode }

function Wrap({ id, label, hint, error, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-ink">{label}</label>
      {children}
      {error ? <p className="text-xs text-loss">{error}</p> : hint ? <p className="text-xs text-ink-muted">{hint}</p> : null}
    </div>
  )
}

export function Input({ label, hint, error, suffix, className = "", ...rest }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <Wrap id={id} label={label} hint={hint} error={error}>
      <div className="relative">
        <input id={id} aria-invalid={!!error} className={`${CONTROL} ${suffix ? "pr-14" : ""} ${error ? "border-loss" : ""} ${className}`} {...rest} />
        {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-ink-subtle">{suffix}</span>}
      </div>
    </Wrap>
  )
}

export function Select({ label, hint, error, className = "", children, ...rest }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId()
  return (
    <Wrap id={id} label={label} hint={hint} error={error}>
      <select id={id} className={`${CONTROL} ${className}`} {...rest}>{children}</select>
    </Wrap>
  )
}
