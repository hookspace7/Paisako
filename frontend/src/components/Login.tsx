import { useId, useMemo, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react"
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { ArrowLeft, ArrowRight, Check, Clock, FlaskConical, Landmark, LoaderCircle, Radio, ShieldCheck, UserCheck, Users } from "lucide-react"
import { loginAccount, signupAccount } from "../api/auth"
import { useAuth } from "../hooks/useAuth"
import { safeNextPath } from "../journey"
import { type AppRole } from "../roles"
import BrandLogo from "./BrandLogo"
import { PasswordInput } from "./ui"
import HostCard from "./landing/HostCard"
import { SAMPLE_HOST } from "./landing/hosts"

type Mode = "signup" | "login"
type Experience = "BEGINNER" | "INTERMEDIATE" | "EXPERIENCED"

const COUNTRIES = [
  { code: "IN", name: "India", dial: "+91" },
  { code: "AE", name: "United Arab Emirates", dial: "+971" },
  { code: "SG", name: "Singapore", dial: "+65" },
  { code: "GB", name: "United Kingdom", dial: "+44" },
  { code: "US", name: "United States", dial: "+1" },
  { code: "OT", name: "Other", dial: "+" },
]

const EXPERIENCE: Array<{ value: Experience; label: string }> = [
  { value: "BEGINNER", label: "Under 1 year" },
  { value: "INTERMEDIATE", label: "1 to 3 years" },
  { value: "EXPERIENCED", label: "3+ years" },
]

const ROLES: Array<{ value: AppRole; title: string; body: string; icon: typeof Users }> = [
  { value: "subscriber", title: "Copy traders", body: "Follow hosts and copy on paper or live", icon: Users },
  { value: "host", title: "Share my trades", body: "Publish your Delta record to followers", icon: Radio },
]

const CONTROL = "h-11 w-full rounded-xl border border-line bg-white px-3.5 text-sm text-ink outline-none transition placeholder:text-ink-subtle focus:border-brand focus:ring-4 focus:ring-brand/10"

function TextField({ label, optional, className = "", ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; optional?: boolean }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
        {optional && <span className="ml-1 font-normal text-ink-subtle">(optional)</span>}
      </label>
      <input id={id} className={`${CONTROL} mt-1.5`} {...rest} />
    </div>
  )
}

function passwordChecks(password: string) {
  return [
    { label: "8+ characters", ok: password.length >= 8 },
    { label: "A number", ok: /\d/.test(password) },
    { label: "Upper and lower case", ok: /[a-z]/.test(password) && /[A-Z]/.test(password) },
    { label: "A symbol", ok: /[^A-Za-z0-9]/.test(password) },
  ]
}

function StrengthMeter({ password }: { password: string }) {
  const checks = passwordChecks(password)
  const score = checks.filter((check) => check.ok).length
  const tone = score <= 1 ? "bg-loss" : score === 2 ? "bg-warn" : score === 3 ? "bg-brand" : "bg-profit"
  const label = ["Too weak", "Weak", "Fair", "Good", "Strong"][score]
  if (!password) return null
  return (
    <div className="mt-2.5" aria-live="polite">
      <div className="flex items-center gap-1.5">
        {checks.map((_, index) => (
          <span key={index} className={`h-1 flex-1 rounded-full transition-colors ${index < score ? tone : "bg-line"}`} />
        ))}
        <span className="ml-2 w-14 text-right text-[11px] font-medium text-ink-muted">{label}</span>
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
        {checks.map((check) => (
          <li key={check.label} className={`flex items-center gap-1.5 text-[11px] ${check.ok ? "text-profit" : "text-ink-subtle"}`}>
            <Check size={11} className={check.ok ? "opacity-100" : "opacity-40"} aria-hidden />
            {check.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

function BrandPanel({ mode }: { mode: Mode }) {
  const steps: Array<{ icon: typeof Users; title: string; body: string }> = [
    { icon: Users, title: "Create your account", body: "Takes about a minute. No broker needed yet." },
    { icon: UserCheck, title: "Get approved", body: "We review every new account before its first sign-in." },
    { icon: FlaskConical, title: "Practise on paper", body: "Follow a host and copy with virtual capital." },
    { icon: Landmark, title: "Connect Delta when ready", body: "We guide you through creating an API key." },
  ]
  return (
    <aside className="relative hidden overflow-hidden rounded-[32px] border border-white bg-hero p-10 shadow-lift lg:flex lg:flex-col">
      <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/50 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-[#C9B8FF]/40 blur-3xl" aria-hidden />
      <Link to="/" aria-label="PaisaKo home" className="relative"><BrandLogo /></Link>
      <div className="relative mt-12 max-w-sm rotate-[-2deg] transition hover:rotate-0">
        <HostCard host={SAMPLE_HOST} />
        <div className="ml-10 mt-3 flex items-center gap-2.5 rounded-2xl border border-white bg-white/90 px-4 py-3 shadow-card ring-1 ring-line/50">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-profit-soft text-profit"><Check size={14} /></span>
          <span className="text-sm">
            <span className="block font-semibold text-ink">Paper copy recorded</span>
            <span className="block text-xs text-ink-muted">Buy BTCUSD, 1 contract</span>
          </span>
        </div>
      </div>
      <div className="relative mt-auto pt-12">
        <h2 className="max-w-[16ch] text-4xl font-semibold leading-[1.1] tracking-[-0.03em] text-ink">
          {mode === "signup" ? "Copy traders you can check first." : "Welcome back to your desk."}
        </h2>
        <ol className="mt-10 space-y-5">
          {steps.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/80 text-brand shadow-card"><Icon size={18} /></span>
              <span>
                <span className="block text-[15px] font-semibold text-ink">{title}</span>
                <span className="block text-sm text-ink-muted">{body}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
      <p className="relative mt-10 flex items-start gap-2 text-xs leading-relaxed text-ink-muted">
        <ShieldCheck size={15} className="mt-px shrink-0 text-brand" aria-hidden />
        Broker keys are verified with Delta, then encrypted before they are stored. Trading involves risk, including loss of capital.
      </p>
    </aside>
  )
}

function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-sm font-semibold text-white shadow-brand transition hover:bg-brand-strong active:scale-[0.99] disabled:opacity-60"
    >
      {busy ? <LoaderCircle size={17} className="animate-spin" /> : null}
      {children}
      {!busy && <ArrowRight size={16} aria-hidden />}
    </button>
  )
}

function errorText(err: unknown, fallback: string) {
  const ax = err as { response?: { data?: { detail?: unknown } }; message?: string }
  const detail = ax.response?.data?.detail
  if (typeof detail === "string") return detail
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg)
  return ax.message || fallback
}

function errorCode(err: unknown) {
  return (err as { response?: { data?: { error?: { code?: string } } } }).response?.data?.error?.code
}

function PendingApproval({ name, email, onBack }: { name: string; email: string; onBack: () => void }) {
  const steps = [
    { title: "Details submitted", body: "Your account has been created.", state: "done" },
    { title: "Admin review", body: "We check new accounts before they can sign in.", state: "current" },
    { title: "Sign in and connect Delta", body: "Use the email and password you just set.", state: "next" },
  ] as const
  return (
    <div className="w-full max-w-[440px]" role="status">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-soft text-warn shadow-card"><Clock size={26} /></span>
      <h1 className="mt-6 text-[28px] font-semibold leading-tight tracking-[-0.03em] text-ink">
        Thanks{name ? `, ${name.split(" ")[0]}` : ""}. Your account is under review.
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-muted">
        We received your details for <span className="font-medium text-ink">{email}</span>. Once an admin approves your account, you can sign in with the email and password you just created.
      </p>
      <ol className="mt-8 space-y-0 rounded-2xl bg-white/80 p-5 shadow-card ring-1 ring-line/60">
        {steps.map((step, index) => (
          <li key={step.title} className="relative flex gap-3.5 pb-5 last:pb-0">
            {index < steps.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-24px)] w-px bg-line" aria-hidden />}
            <span className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
              step.state === "done" ? "bg-profit text-white" : step.state === "current" ? "bg-warn-soft text-warn ring-4 ring-warn/10" : "bg-canvas text-ink-subtle"
            }`}>
              {step.state === "done" ? <Check size={14} /> : step.state === "current" ? <Clock size={13} /> : index + 1}
            </span>
            <span className="pt-0.5">
              <span className="block text-sm font-semibold text-ink">{step.title}</span>
              <span className="block text-xs text-ink-muted">{step.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={onBack}
        className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-line bg-white text-sm font-semibold text-ink shadow-card transition hover:border-line-strong"
      >
        <ArrowLeft size={16} aria-hidden /> Back to sign in
      </button>
    </div>
  )
}

export default function Login({ error }: { error?: string }) {
  const { refresh } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedRole: AppRole = searchParams.get("role") === "host" ? "host" : "subscriber"
  const requestedMode = searchParams.get("mode")
  const [mode, setMode] = useState<Mode>(
    requestedMode === "signup" || (!requestedMode && searchParams.get("role") === "subscriber") ? "signup" : "login",
  )
  const [role, setRole] = useState<AppRole>(requestedRole)
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [country, setCountry] = useState("IN")
  const [mobile, setMobile] = useState("")
  const [experience, setExperience] = useState<Experience | null>(null)
  const [accepted, setAccepted] = useState(false)
  const [formError, setFormError] = useState<string | null>(error || null)
  const [pendingNotice, setPendingNotice] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState<{ name: string; email: string } | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const dial = useMemo(() => COUNTRIES.find((c) => c.code === country)?.dial ?? "+", [country])

  const switchMode = (next: Mode) => {
    setMode(next)
    setFormError(null)
    setPendingNotice(null)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError(null)
    setPendingNotice(null)
    if (mode === "signup") {
      if (password.length < 8) return setFormError("Use at least 8 characters for your password.")
      if (!experience) return setFormError("Tell us how long you have been trading.")
      if (!accepted) return setFormError("Please confirm you understand the risks of copy trading.")
    }
    setSubmitting(true)
    try {
      if (mode === "signup") {
        const digits = mobile.replace(/\D/g, "")
        const result = await signupAccount({
          email: email.trim(),
          password,
          full_name: fullName.trim(),
          role,
          country,
          trading_experience: experience ?? undefined,
          mobile_number: digits ? (dial === "+" ? `+${digits}` : `${dial}${digits}`) : undefined,
        })
        setPassword("")
        setSubmitted({ name: result.user.user_name, email: result.user.email })
        return
      }
      const result = await loginAccount({ email: email.trim(), password })
      if (result.redirect === "/admin") {
        navigate("/admin", { replace: true })
        return
      }
      const nextRole = (result.user?.role || role) as AppRole
      await refresh({ silent: true, requireAuthenticated: true })
      navigate(safeNextPath(searchParams.get("next") || location.pathname, nextRole), { replace: true })
    } catch (err) {
      const message = errorText(err, mode === "signup" ? "Could not create your account." : "Could not sign you in.")
      if (errorCode(err) === "ACCOUNT_PENDING") setPendingNotice(message)
      else setFormError(message)
    } finally {
      setSubmitting(false)
    }
  }

  const signup = mode === "signup"

  return (
    <div className="grid min-h-[100dvh] gap-4 p-3 font-ui text-ink sm:p-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      <BrandPanel mode={mode} />

      <main className="flex flex-col">
        <div className="flex items-center justify-between px-2 py-2 sm:px-4">
          <Link to="/" aria-label="PaisaKo home" className="lg:invisible"><BrandLogo size="sm" /></Link>
          <Link to="/discover" className="rounded-full px-3 py-2 text-sm font-medium text-ink-muted transition hover:bg-white hover:text-ink">Browse as guest</Link>
        </div>

        <div className="flex flex-1 items-center justify-center px-2 py-8 sm:px-6">
          {submitted ? (
            <PendingApproval
              name={submitted.name}
              email={submitted.email}
              onBack={() => {
                setSubmitted(null)
                switchMode("login")
              }}
            />
          ) : (
          <div className="w-full max-w-[440px]">
            <div className="grid grid-cols-2 rounded-full bg-white/70 p-1 shadow-card ring-1 ring-line/60" role="tablist" aria-label="Account">
              {(["login", "signup"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={mode === value}
                  onClick={() => switchMode(value)}
                  className={`h-10 rounded-full text-sm font-semibold transition ${mode === value ? "bg-brand text-white shadow-brand" : "text-ink-muted hover:text-ink"}`}
                >
                  {value === "login" ? "Sign in" : "Create account"}
                </button>
              ))}
            </div>

            <h1 className="mt-8 text-[28px] font-semibold leading-tight tracking-[-0.03em] text-ink">
              {signup ? "Create your PaisaKo account" : "Sign in to PaisaKo"}
            </h1>
            <p className="mt-1.5 text-sm text-ink-muted">
              {signup ? "We review every new account. Once approved, you start on paper." : "Use the email and password you signed up with."}
            </p>

            <form className="mt-7 space-y-4" onSubmit={submit} noValidate={false}>
              {signup && (
                <fieldset>
                  <legend className="text-sm font-medium text-ink">I want to</legend>
                  <div className="mt-1.5 grid grid-cols-2 gap-2.5">
                    {ROLES.map(({ value, title, body, icon: Icon }) => {
                      const on = role === value
                      return (
                        <label key={value} className={`relative cursor-pointer rounded-2xl border p-3.5 transition ${on ? "border-brand bg-brand-soft ring-4 ring-brand/10" : "border-line bg-white hover:border-line-strong"}`}>
                          <input type="radio" name="role" value={value} checked={on} onChange={() => setRole(value)} className="sr-only" />
                          <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${on ? "bg-brand text-white" : "bg-canvas text-ink-muted"}`}><Icon size={16} /></span>
                          <span className="mt-2.5 block text-sm font-semibold text-ink">{title}</span>
                          <span className="mt-0.5 block text-xs leading-snug text-ink-muted">{body}</span>
                          {on && <Check size={15} className="absolute right-3 top-3 text-brand" aria-hidden />}
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              )}

              {signup && <TextField label="Full name" autoComplete="name" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Riya Sharma" />}
              <TextField label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />

              {signup && (
                <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-3">
                  <div>
                    <label htmlFor="signup-country" className="text-sm font-medium text-ink">Country</label>
                    <select id="signup-country" value={country} onChange={(e) => setCountry(e.target.value)} autoComplete="country" className={`${CONTROL} mt-1.5`}>
                      {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="signup-mobile" className="text-sm font-medium text-ink">Mobile <span className="font-normal text-ink-subtle">(optional)</span></label>
                    <div className="relative mt-1.5">
                      <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm text-ink-muted">{dial}</span>
                      <input
                        id="signup-mobile"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel-national"
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value)}
                        placeholder="98765 43210"
                        className={`${CONTROL} ${dial.length > 3 ? "pl-14" : "pl-12"}`}
                      />
                    </div>
                  </div>
                </div>
              )}

              {signup && (
                <fieldset>
                  <legend className="text-sm font-medium text-ink">Trading experience</legend>
                  <div className="mt-1.5 grid grid-cols-3 gap-2">
                    {EXPERIENCE.map((option) => (
                      <label key={option.value} className={`flex h-11 cursor-pointer items-center justify-center rounded-xl border text-sm font-medium transition ${experience === option.value ? "border-brand bg-brand-soft text-brand" : "border-line bg-white text-ink-muted hover:border-line-strong"}`}>
                        <input type="radio" name="experience" value={option.value} checked={experience === option.value} onChange={() => setExperience(option.value)} className="sr-only" />
                        {option.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div>
                <PasswordInput
                  label="Password"
                  autoComplete={signup ? "new-password" : "current-password"}
                  required
                  minLength={signup ? 8 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={signup ? "At least 8 characters" : "Your password"}
                />
                {signup && <StrengthMeter password={password} />}
              </div>

              {signup && (
                <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-white/70 p-3 text-xs leading-relaxed text-ink-muted ring-1 ring-line/60">
                  <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong accent-[#2F7BF5]" />
                  I understand that trading involves risk, copied results can differ from the host, and past performance does not guarantee future returns.
                </label>
              )}

              {formError && <p role="alert" className="rounded-xl bg-loss-soft px-3.5 py-2.5 text-sm text-loss">{formError}</p>}
              {pendingNotice && (
                <p role="status" className="flex items-start gap-2.5 rounded-xl bg-warn-soft px-3.5 py-3 text-sm text-ink">
                  <Clock size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />
                  {pendingNotice}
                </p>
              )}

              <SubmitButton busy={submitting}>{submitting ? "Please wait" : signup ? "Create account" : "Sign in"}</SubmitButton>
            </form>

            <p className="mt-6 text-center text-sm text-ink-muted">
              {signup ? "Already have an account?" : "New to PaisaKo?"}{" "}
              <button type="button" onClick={() => switchMode(signup ? "login" : "signup")} className="font-semibold text-brand hover:underline">
                {signup ? "Sign in" : "Create an account"}
              </button>
            </p>
          </div>
          )}
        </div>
      </main>
    </div>
  )
}
