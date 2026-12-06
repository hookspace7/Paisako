import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import {
  ArrowRight, Check, CircleCheck, Copy, ExternalLink, KeyRound, LoaderCircle, Lock, LogOut, Network, ShieldCheck,
  SquareMousePointer, Tag, ToggleRight, TriangleAlert, type LucideIcon,
} from "lucide-react"
import { apiClient } from "../api/client"
import { completeOnboarding, loginWithDelta, logout } from "../api/auth"
import { useAuth } from "../hooks/useAuth"
import BrandLogo from "./BrandLogo"
import { PasswordInput } from "./ui"

const DELTA_KEYS_URL = "https://india.delta.exchange/app/account/manageapikeys"
const ENVIRONMENTS = [
  { value: "https://api.india.delta.exchange", label: "India live" },
  { value: "https://cdn-ind.testnet.deltaex.org", label: "Testnet (demo)" },
]

function CopyChip({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  return (
    <button type="button" onClick={copy} className="group flex w-full items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 text-left ring-1 ring-line transition hover:ring-brand/40">
      <code className="truncate font-mono text-[13px] text-ink">{value}</code>
      <span className={`flex shrink-0 items-center gap-1 text-xs font-medium ${copied ? "text-profit" : "text-brand"}`}>
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  )
}

function GuideStep({ n, icon: Icon, title, done, onToggle, children }: { n: number; icon: LucideIcon; title: string; done: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <li className="relative flex gap-4 pb-7 last:pb-0">
      <span className="absolute bottom-0 left-5 top-11 w-px bg-line last:hidden" aria-hidden />
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={done}
        aria-label={done ? `Mark step ${n} as not done` : `Mark step ${n} as done`}
        className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${done ? "bg-profit text-white" : "bg-white text-brand shadow-card ring-1 ring-line/70 hover:ring-brand/40"}`}
      >
        {done ? <Check size={18} /> : <Icon size={18} />}
      </button>
      <div className="min-w-0 flex-1 pt-1.5">
        <h3 className={`text-[15px] font-semibold ${done ? "text-ink-muted line-through decoration-ink-subtle/60" : "text-ink"}`}>
          <span className="mr-1.5 text-ink-subtle">{n}.</span>{title}
        </h3>
        <div className="mt-1.5 space-y-2.5 text-sm leading-relaxed text-ink-muted">{children}</div>
      </div>
    </li>
  )
}

const DELTA_ERRORS: Array<[string, string]> = [
  ["invalid_api_key", "Delta did not recognise this API key. Check you copied the whole key, and that the environment matches where you created it."],
  ["signature", "The API secret does not match this key. Copy the secret again, or create a new key if you no longer have it."],
  ["unauthorizedapiaccess", "This key is missing a permission. Edit it on Delta and turn on Read Data and Trading."],
  ["expired", "Delta rejected the request time. Check your computer clock is correct, then try again."],
]

function errorText(err: unknown) {
  const ax = err as { response?: { data?: { detail?: unknown } }; message?: string }
  const detail = typeof ax.response?.data?.detail === "string" ? ax.response.data.detail : ax.message || "Delta rejected the connection."
  const lower = detail.toLowerCase()
  return DELTA_ERRORS.find(([code]) => lower.includes(code))?.[1] ?? detail
}

export default function BrokerOnboarding() {
  const { user, refresh } = useAuth()
  const host = user?.role === "host"
  const firstName = (user?.user_name || "").split(" ")[0]
  const [ips, setIps] = useState<string[] | null>(null)
  const [done, setDone] = useState<boolean[]>(Array(6).fill(false))
  const [apiKey, setApiKey] = useState("")
  const [apiSecret, setApiSecret] = useState("")
  const [baseUrl, setBaseUrl] = useState(ENVIRONMENTS[0].value)
  const [busy, setBusy] = useState(false)
  const [skipping, setSkipping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    apiClient.get<{ ips: string[] }>("/api/auth/delta/server-ips")
      .then(({ data }) => setIps(data.ips))
      .catch(() => setIps([]))
  }, [])

  const toggle = (index: number) => setDone((list) => list.map((value, i) => (i === index ? !value : value)))
  const completed = done.filter(Boolean).length

  const connect = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await loginWithDelta({ api_key: apiKey.trim(), api_secret: apiSecret.trim(), base_url: baseUrl })
      setConnected(true)
      setDone(Array(6).fill(true))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const skip = async () => {
    setSkipping(true)
    try {
      await completeOnboarding()
    } finally {
      await refresh({ silent: true })
      setSkipping(false)
    }
  }

  const signOut = async () => {
    await logout().catch(() => {})
    await refresh({ silent: true })
  }

  const ipBlocked = error?.toLowerCase().includes("whitelist")

  return (
    <div className="min-h-[100dvh] font-ui text-ink">
      <header className="px-3 pt-3">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between rounded-full border border-white bg-white/80 px-4 shadow-card ring-1 ring-line/50 backdrop-blur-xl">
          <BrandLogo size="sm" />
          <div className="flex items-center gap-1">
            <span className="hidden text-sm text-ink-muted sm:inline">{user?.email}</span>
            <button type="button" onClick={signOut} className="ml-2 flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink-muted transition hover:bg-canvas hover:text-ink">
              <LogOut size={15} /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-16 pt-10 sm:px-8">
        <ol className="flex flex-wrap items-center gap-2 text-xs font-semibold" aria-label="Setup progress">
          <li className="flex items-center gap-1.5 rounded-full bg-profit-soft px-3 py-1.5 text-profit"><Check size={13} /> Account created</li>
          <li className="h-px w-6 bg-line-strong" aria-hidden />
          <li className={`rounded-full px-3 py-1.5 ${connected ? "bg-profit-soft text-profit" : "bg-brand text-white shadow-brand"}`}>{connected ? "Broker connected" : "Connect your broker"}</li>
          <li className="h-px w-6 bg-line-strong" aria-hidden />
          <li className="rounded-full bg-white px-3 py-1.5 text-ink-muted ring-1 ring-line">{host ? "Publish your trades" : "Start copying"}</li>
        </ol>

        <h1 className="mt-6 max-w-3xl text-3xl font-semibold leading-tight tracking-[-0.03em] text-ink md:text-[40px]">
          {firstName ? `Welcome, ${firstName}. ` : ""}Let's connect your Delta account.
        </h1>
        <p className="mt-3 max-w-2xl text-ink-muted">
          {host
            ? "Followers can only see a verified record once your Delta account is linked. It takes about five minutes."
            : "You need this for live copying. Paper copying works without it, so you can also skip and connect later."}
        </p>

        <div className="mt-6 flex flex-wrap gap-2.5">
          <span className="flex items-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-ink shadow-card ring-2 ring-brand">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#111A2E] text-[11px] font-bold text-white">Δ</span>
            Delta Exchange India
            <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">Supported</span>
          </span>
          <span className="flex items-center gap-2 rounded-2xl bg-white/60 px-4 py-2.5 text-sm font-medium text-ink-subtle ring-1 ring-line">
            Zerodha Kite
            <span className="rounded-full bg-canvas px-2 py-0.5 text-[11px] font-medium">Coming soon</span>
          </span>
        </div>

        <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <section className="rounded-card border border-white bg-card p-6 shadow-card ring-1 ring-line/50 sm:p-8" aria-labelledby="guide-title">
            <div className="flex items-center justify-between gap-4">
              <h2 id="guide-title" className="text-lg font-semibold text-ink">Create a Delta API key</h2>
              <span className="text-xs font-medium text-ink-muted">{completed} of 6 done</span>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-line" aria-hidden>
              <div className="h-full rounded-full bg-profit transition-all duration-500" style={{ width: `${(completed / 6) * 100}%` }} />
            </div>

            <ol className="mt-7">
              <GuideStep n={1} icon={SquareMousePointer} title="Open API keys on Delta" done={done[0]} onToggle={() => toggle(0)}>
                <p>Log in to Delta Exchange India with two-factor authentication turned on. Open your profile menu and choose <b className="text-ink">API Keys</b>.</p>
                <a href={DELTA_KEYS_URL} target="_blank" rel="noopener noreferrer" onClick={() => !done[0] && toggle(0)} className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3.5 py-2 text-sm font-semibold text-brand transition hover:bg-brand-tint">
                  Open Delta API keys <ExternalLink size={14} />
                </a>
              </GuideStep>

              <GuideStep n={2} icon={Tag} title="Name the key" done={done[1]} onToggle={() => toggle(1)}>
                <p>Click <b className="text-ink">Create New Key</b> and call it something like <b className="text-ink">PaisaKo</b>. Use a key only for PaisaKo, so you can revoke it without affecting anything else.</p>
              </GuideStep>

              <GuideStep n={3} icon={Network} title="Whitelist these IP addresses" done={done[2]} onToggle={() => toggle(2)}>
                <p>Delta only accepts trading keys from approved addresses. Paste these into <b className="text-ink">Whitelisted IPs</b>, separated by a comma.</p>
                {ips === null ? (
                  <div className="h-10 animate-pulse rounded-xl bg-line/60" />
                ) : ips.length ? (
                  <div className="grid gap-2">
                    {ips.map((ip) => <CopyChip key={ip} value={ip} />)}
                    {ips.length > 1 && <CopyChip value={ips.join(",")} />}
                  </div>
                ) : (
                  <p className="rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn">We could not detect the server address. Try connecting below and we will show the exact address Delta asks for.</p>
                )}
              </GuideStep>

              <GuideStep n={4} icon={ToggleRight} title="Turn on Read Data and Trading" done={done[3]} onToggle={() => toggle(3)}>
                <p>
                  Delta needs the <b className="text-ink">Trading</b> permission to share positions and wallet balances
                  {host ? ", which build your verified record." : ", and to place your live copy orders."}
                </p>
                <p className="flex items-start gap-2 rounded-xl bg-canvas px-3 py-2 text-xs"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-brand" />Delta API keys cannot withdraw or transfer funds out of your account.</p>
              </GuideStep>

              <GuideStep n={5} icon={KeyRound} title="Create, verify and copy" done={done[4]} onToggle={() => toggle(4)}>
                <p>Confirm with your email OTP and 2FA code. Delta then shows the <b className="text-ink">API key</b> and <b className="text-ink">secret</b>. Copy both right away: the secret is shown only once.</p>
              </GuideStep>

              <GuideStep n={6} icon={Lock} title="Paste them here" done={done[5]} onToggle={() => toggle(5)}>
                <p>Paste both values into the form and choose <b className="text-ink">India live</b>. Testnet keys only work if you created them on demo.delta.exchange.</p>
              </GuideStep>
            </ol>
          </section>

          <aside className="lg:sticky lg:top-6">
            {connected ? (
              <div className="rounded-card border border-white bg-tint-green p-8 text-center shadow-card ring-1 ring-line/50">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-profit text-white shadow-card"><CircleCheck size={28} /></span>
                <h2 className="mt-5 text-xl font-semibold text-ink">Delta is connected</h2>
                <p className="mt-2 text-sm text-ink-muted">
                  {host ? "Your trades will start syncing to your host record." : "You can now switch any host you follow to live copying."}
                </p>
                <button type="button" onClick={() => void refresh({ silent: true })} className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-sm font-semibold text-white shadow-brand transition hover:bg-brand-strong">
                  Continue to your desk <ArrowRight size={16} />
                </button>
              </div>
            ) : (
              <form onSubmit={connect} className="rounded-card border border-white bg-card p-6 shadow-lift ring-1 ring-line/50 sm:p-7">
                <h2 className="text-lg font-semibold text-ink">Connect Delta</h2>
                <p className="mt-1 text-sm text-ink-muted">We check the key with Delta before saving it.</p>

                <div className="mt-6 space-y-4">
                  <div>
                    <label htmlFor="delta-key" className="text-sm font-medium text-ink">API key</label>
                    <input
                      id="delta-key"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Paste your API key"
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-white px-3.5 font-mono text-sm text-ink outline-none transition placeholder:font-ui placeholder:text-ink-subtle focus:border-brand focus:ring-4 focus:ring-brand/10"
                    />
                  </div>
                  <PasswordInput label="API secret" required autoComplete="off" spellCheck={false} value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} placeholder="Paste your API secret" />
                  <fieldset>
                    <legend className="text-sm font-medium text-ink">Environment</legend>
                    <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl bg-canvas p-1 ring-1 ring-line">
                      {ENVIRONMENTS.map((env) => (
                        <label key={env.value} className={`flex h-9 cursor-pointer items-center justify-center rounded-lg text-sm font-medium transition ${baseUrl === env.value ? "bg-white text-brand shadow-card" : "text-ink-muted"}`}>
                          <input type="radio" name="env" value={env.value} checked={baseUrl === env.value} onChange={() => setBaseUrl(env.value)} className="sr-only" />
                          {env.label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </div>

                {error && (
                  <div role="alert" className="mt-4 rounded-xl bg-loss-soft px-3.5 py-3 text-sm text-loss">
                    <p className="flex items-start gap-2"><TriangleAlert size={15} className="mt-0.5 shrink-0" />{error}</p>
                    {ipBlocked && <p className="mt-2 text-xs text-ink-muted">Add that address in step 3 on Delta, wait about a minute, then try again.</p>}
                  </div>
                )}

                <button type="submit" disabled={busy} className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-sm font-semibold text-white shadow-brand transition hover:bg-brand-strong active:scale-[0.99] disabled:opacity-60">
                  {busy ? <><LoaderCircle size={17} className="animate-spin" /> Checking with Delta</> : <>Verify and connect <ArrowRight size={16} /></>}
                </button>

                <ul className="mt-6 space-y-2.5 border-t border-line pt-5 text-xs text-ink-muted">
                  <li className="flex items-start gap-2"><ShieldCheck size={14} className="mt-px shrink-0 text-brand" />Your secret is encrypted before it is stored.</li>
                  <li className="flex items-start gap-2"><Lock size={14} className="mt-px shrink-0 text-brand" />We never ask for your Delta password.</li>
                  <li className="flex items-start gap-2"><KeyRound size={14} className="mt-px shrink-0 text-brand" />Disconnect anytime in Settings, or revoke the key on Delta.</li>
                </ul>
              </form>
            )}

            {!connected && (
              <button type="button" onClick={skip} disabled={skipping} className="mt-4 w-full rounded-xl px-4 py-3 text-sm font-medium text-ink-muted transition hover:bg-white/70 hover:text-ink disabled:opacity-60">
                {skipping ? "One moment" : host ? "Skip for now" : "Skip for now and start on paper"}
              </button>
            )}
          </aside>
        </div>
      </main>
    </div>
  )
}
