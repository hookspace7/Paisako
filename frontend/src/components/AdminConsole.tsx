import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import { Check, Clock, Globe, LoaderCircle, LogOut, Phone, RefreshCw, Search, ShieldCheck, TrendingUp, UserCheck, UserX, X } from "lucide-react"
import { adminLogin, adminLogout, getAdminSession, listApprovalUsers, reviewUser, type AdminAccount, type ApprovalCounts, type ApprovalUser } from "../api/admin"
import type { ApprovalStatus } from "../api/auth"
import BrandLogo from "./BrandLogo"
import { Avatar, Badge, EmptyState, PasswordInput } from "./ui"

const CONTROL = "h-11 w-full rounded-xl border border-line bg-white px-3.5 text-sm text-ink outline-none transition placeholder:text-ink-subtle focus:border-brand focus:ring-4 focus:ring-brand/10"

const STATUS: Record<ApprovalStatus, { label: string; tone: "warn" | "profit" | "loss"; icon: typeof Clock; tint: string }> = {
  PENDING: { label: "Pending", tone: "warn", icon: Clock, tint: "bg-tint-amber" },
  APPROVED: { label: "Approved", tone: "profit", icon: UserCheck, tint: "bg-tint-green" },
  REJECTED: { label: "Rejected", tone: "loss", icon: UserX, tint: "bg-tint-violet" },
}

function message(err: unknown, fallback: string) {
  return (err as { message?: string })?.message || fallback
}

function formatDate(value: string | null) {
  if (!value) return null
  const iso = value.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
}

function AdminLogin({ onSignedIn }: { onSignedIn: (admin: AdminAccount) => void }) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const result = await adminLogin(username.trim(), password)
      onSignedIn(result.admin)
    } catch (err) {
      setError(message(err, "Could not sign in."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-canvas p-4 font-ui text-ink">
      <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-brand/10 blur-3xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-40 -right-24 h-96 w-96 rounded-full bg-[#C9B8FF]/30 blur-3xl" aria-hidden />
      <div className="relative w-full max-w-[400px]">
        <div className="flex items-center justify-between">
          <Link to="/" aria-label="PaisaKo home"><BrandLogo size="sm" /></Link>
          <Badge tone="brand">Admin</Badge>
        </div>
        <form onSubmit={submit} className="mt-6 rounded-[28px] border border-white bg-card p-7 shadow-lift">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand text-white shadow-brand"><ShieldCheck size={22} /></span>
          <h1 className="mt-5 text-2xl font-semibold tracking-[-0.02em]">Admin console</h1>
          <p className="mt-1 text-sm text-ink-muted">Sign in to review and approve new accounts.</p>
          <div className="mt-6 space-y-4">
            <div>
              <label htmlFor="admin-username" className="text-sm font-medium text-ink">Email</label>
              <input id="admin-username" type="email" className={`${CONTROL} mt-1.5`} autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin@example.com" />
            </div>
            <PasswordInput label="Password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your admin password" />
            {error && <p role="alert" className="rounded-xl bg-loss-soft px-3.5 py-2.5 text-sm text-loss">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-sm font-semibold text-white shadow-brand transition hover:bg-brand-strong active:scale-[0.99] disabled:opacity-60"
            >
              {busy && <LoaderCircle size={17} className="animate-spin" />}
              {busy ? "Signing in" : "Sign in"}
            </button>
          </div>
        </form>
        <p className="mt-5 text-center text-xs text-ink-subtle">Restricted area. Sign-in attempts are rate limited.</p>
      </div>
    </div>
  )
}

function UserRow({ user, onReviewed }: { user: ApprovalUser; onReviewed: (counts: ApprovalCounts) => void }) {
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null)
  const [error, setError] = useState<string | null>(null)

  const act = async (decision: "approve" | "reject") => {
    setBusy(decision)
    setError(null)
    try {
      const result = await reviewUser(user.user_id, decision, decision === "reject" ? note.trim() : undefined)
      onReviewed(result.counts)
    } catch (err) {
      setError(message(err, "Could not update this account."))
      setBusy(null)
    }
  }

  const meta = [
    user.mobile_number && { icon: Phone, text: user.mobile_number },
    user.country && { icon: Globe, text: user.country },
    user.trading_experience && { icon: TrendingUp, text: user.trading_experience },
  ].filter(Boolean) as Array<{ icon: typeof Phone; text: string }>

  return (
    <li className="rounded-2xl border border-white bg-white/90 p-4 shadow-card ring-1 ring-line/50 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          <Avatar name={user.full_name} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-[15px] font-semibold text-ink">{user.full_name}</p>
              <Badge tone={user.role === "host" ? "brand" : "neutral"}>{user.role === "host" ? "Host" : "Subscriber"}</Badge>
            </div>
            <p className="truncate text-sm text-ink-muted">{user.email}</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
              {meta.map(({ icon: Icon, text }) => (
                <span key={text} className="inline-flex items-center gap-1.5"><Icon size={12} className="text-ink-subtle" aria-hidden />{text}</span>
              ))}
              <span className="inline-flex items-center gap-1.5"><Clock size={12} className="text-ink-subtle" aria-hidden />Signed up {formatDate(user.created_at)}</span>
            </div>
            {user.status !== "PENDING" && user.reviewed_at && (
              <p className="mt-1.5 text-xs text-ink-subtle">
                {STATUS[user.status].label} by {user.reviewed_by || "admin"} on {formatDate(user.reviewed_at)}
                {user.review_note ? `: "${user.review_note}"` : ""}
              </p>
            )}
          </div>
        </div>
        {!rejecting && (
          <div className="flex shrink-0 gap-2 sm:justify-end">
            {user.status !== "APPROVED" && (
              <button
                type="button"
                onClick={() => act("approve")}
                disabled={busy !== null}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-profit px-4 text-sm font-semibold text-white shadow-card transition hover:brightness-95 disabled:opacity-60 sm:flex-none"
              >
                {busy === "approve" ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
                Approve
              </button>
            )}
            {user.status !== "REJECTED" && (
              <button
                type="button"
                onClick={() => setRejecting(true)}
                disabled={busy !== null}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-4 text-sm font-semibold text-loss transition hover:border-loss/40 hover:bg-loss-soft disabled:opacity-60 sm:flex-none"
              >
                <X size={15} /> {user.status === "APPROVED" ? "Revoke" : "Reject"}
              </button>
            )}
          </div>
        )}
      </div>
      {rejecting && (
        <div className="mt-4 rounded-xl bg-loss-soft/60 p-3.5 ring-1 ring-loss/10">
          <label htmlFor={`note-${user.user_id}`} className="text-xs font-medium text-ink">Reason <span className="font-normal text-ink-subtle">(optional, for your records)</span></label>
          <input id={`note-${user.user_id}`} className={`${CONTROL} mt-1.5 h-10`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="For example: duplicate account" autoFocus />
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setRejecting(false)} disabled={busy !== null} className="h-9 rounded-lg px-3.5 text-sm font-medium text-ink-muted hover:text-ink">Cancel</button>
            <button
              type="button"
              onClick={() => act("reject")}
              disabled={busy !== null}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-loss px-3.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
            >
              {busy === "reject" && <LoaderCircle size={14} className="animate-spin" />}
              {user.status === "APPROVED" ? "Revoke access" : "Reject account"}
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-loss">{error}</p>}
    </li>
  )
}

function Approvals({ admin, onSignedOut }: { admin: AdminAccount; onSignedOut: () => void }) {
  const [status, setStatus] = useState<ApprovalStatus>("PENDING")
  const [users, setUsers] = useState<ApprovalUser[]>([])
  const [counts, setCounts] = useState<ApprovalCounts>({ PENDING: 0, APPROVED: 0, REJECTED: 0 })
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (next: ApprovalStatus) => {
    setLoading(true)
    setError(null)
    try {
      const result = await listApprovalUsers(next)
      setUsers(result.users)
      setCounts(result.counts)
    } catch (err) {
      const code = (err as { response?: { status?: number } }).response?.status
      if (code === 401) return onSignedOut()
      setError(message(err, "Could not load accounts."))
    } finally {
      setLoading(false)
    }
  }, [onSignedOut])

  useEffect(() => { load(status) }, [load, status])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? users.filter((u) => `${u.full_name} ${u.email} ${u.mobile_number ?? ""}`.toLowerCase().includes(q)) : users
  }, [users, query])

  const signOut = async () => {
    await adminLogout().catch(() => undefined)
    onSignedOut()
  }

  return (
    <div className="min-h-[100dvh] bg-canvas font-ui text-ink">
      <div className="mx-auto max-w-5xl px-4 pb-16 pt-4 sm:px-6">
        <header className="flex items-center justify-between rounded-full border border-white bg-white/90 py-2 pl-5 pr-2 shadow-card backdrop-blur">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" />
            <Badge tone="brand">Admin</Badge>
          </div>
          <div className="flex items-center gap-1">
            <span className="hidden px-2 text-sm text-ink-muted sm:inline">Signed in as <span className="font-medium text-ink">{admin.username}</span></span>
            <button type="button" onClick={signOut} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-ink-muted transition hover:bg-canvas hover:text-ink">
              <LogOut size={15} /> Sign out
            </button>
          </div>
        </header>

        <div className="mt-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.03em]">Account approvals</h1>
            <p className="mt-1 text-sm text-ink-muted">New sign-ups cannot log in until you approve them. Revoking access signs a user out on their next request.</p>
          </div>
          <button type="button" onClick={() => load(status)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-white px-3.5 text-sm font-medium text-ink shadow-card transition hover:border-line-strong">
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {(Object.keys(STATUS) as ApprovalStatus[]).map((key) => {
            const { label, icon: Icon, tint, tone } = STATUS[key]
            const active = key === status
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (key === status) return
                  setUsers([])
                  setLoading(true)
                  setStatus(key)
                }}
                aria-pressed={active}
                className={`flex items-center gap-4 rounded-card border p-5 text-left transition ${tint} ${active ? "border-brand shadow-lift ring-4 ring-brand/10" : "border-white shadow-card hover:shadow-lift"}`}
              >
                <span className={`flex h-11 w-11 items-center justify-center rounded-xl bg-white shadow-card ${tone === "warn" ? "text-warn" : tone === "profit" ? "text-profit" : "text-loss"}`}><Icon size={20} /></span>
                <span>
                  <span className="block text-sm font-medium text-ink-muted">{label}</span>
                  <span className="block text-2xl font-semibold tabular-nums text-ink">{counts[key]}</span>
                </span>
              </button>
            )
          })}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{STATUS[status].label} accounts</h2>
          <div className="relative w-full sm:w-72">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-subtle" aria-hidden />
            <input aria-label="Search accounts" className={`${CONTROL} h-10 pl-10`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email or mobile" />
          </div>
        </div>

        {error && <p role="alert" className="mt-4 rounded-xl bg-loss-soft px-4 py-3 text-sm text-loss">{error}</p>}

        {loading && users.length === 0 ? (
          <div className="mt-4 space-y-3" aria-hidden>
            {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-white/70" />)}
          </div>
        ) : visible.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-white bg-white/80 shadow-card">
            <EmptyState icon={<UserCheck size={18} />} title={query ? "No matching accounts" : status === "PENDING" ? "No accounts waiting" : `No ${STATUS[status].label.toLowerCase()} accounts`}>
              {query ? "Try a different name or email." : status === "PENDING" ? "New sign-ups will appear here for review." : undefined}
            </EmptyState>
          </div>
        ) : (
          <ul className="mt-4 space-y-3">
            {visible.map((user) => (
              <UserRow
                key={user.user_id}
                user={user}
                onReviewed={(next) => {
                  setCounts(next)
                  setUsers((list) => list.filter((u) => u.user_id !== user.user_id))
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

export default function AdminConsole() {
  const [admin, setAdmin] = useState<AdminAccount | null>(null)
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    getAdminSession()
      .then((session) => setAdmin(session.authenticated && session.admin ? session.admin : null))
      .catch(() => setAdmin(null))
      .finally(() => setChecking(false))
  }, [])

  const signedOut = useCallback(() => setAdmin(null), [])

  if (checking) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-canvas text-ink-muted">
        <LoaderCircle size={22} className="animate-spin" aria-label="Loading" />
      </div>
    )
  }
  return admin ? <Approvals admin={admin} onSignedOut={signedOut} /> : <AdminLogin onSignedIn={setAdmin} />
}
