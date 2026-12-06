import { useId, useState, type InputHTMLAttributes } from "react"
import { Eye, EyeOff } from "lucide-react"

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string; hint?: string }

export default function PasswordInput({ label, hint, className = "", id, ...rest }: Props) {
  const fallbackId = useId()
  const inputId = id ?? fallbackId
  const [visible, setVisible] = useState(false)
  return (
    <div className={className}>
      <label htmlFor={inputId} className="text-sm font-medium text-ink">{label}</label>
      <div className="relative mt-1.5">
        <input
          id={inputId}
          type={visible ? "text" : "password"}
          className="h-11 w-full rounded-xl border border-line bg-white pl-3.5 pr-11 text-sm text-ink outline-none transition placeholder:text-ink-subtle focus:border-brand focus:ring-4 focus:ring-brand/10"
          {...rest}
        />
        <button
          type="button"
          onClick={() => setVisible((value) => !value)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-canvas hover:text-ink"
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      {hint && <p className="mt-1.5 text-xs text-ink-muted">{hint}</p>}
    </div>
  )
}
