import type { ReactNode } from "react"
import { Activity, BadgeCheck, Bell, BookOpen, ChartLine, House, LifeBuoy, LogOut, Search, Settings, Users, Zap } from "lucide-react"
import { Avatar, ModeBadge } from "../ui"
import BrandLogo from "../BrandLogo"
import { formatMoney, formatPct } from "../../utils/format"

export type PageId = "home" | "traders" | "activity" | "markets" | "settings"

const PRIMARY: { id: PageId; label: string; icon: typeof House }[] = [
  { id: "home", label: "Home", icon: House },
  { id: "traders", label: "Traders", icon: Users },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "markets", label: "Markets", icon: ChartLine },
  { id: "settings", label: "Settings", icon: Settings },
]

const SECONDARY = [
  { label: "Learn", icon: BookOpen },
  { label: "Support", icon: LifeBuoy },
]

type Props = { page: PageId; onNavigate: (id: PageId) => void; title: string; children: ReactNode }

export default function PreviewShell({ page, onNavigate, title, children }: Props) {
  return (
    <div className="flex min-h-[calc(100vh-41px)] gap-6 bg-canvas p-3 md:p-5">
      <aside className="sticky top-5 hidden h-[calc(100vh-81px)] w-60 shrink-0 flex-col rounded-3xl border border-line/70 bg-panel p-4 shadow-card lg:flex">
        <BrandLogo className="mb-5 ml-1" />

        <div className="rounded-2xl bg-gradient-to-br from-[#E2EEFF] via-[#EAEFFF] to-[#F1E9FF] p-4 text-center">
          <Avatar name="Bikram Singh" size="lg" className="mx-auto ring-4 ring-white" />
          <p className="mt-2 text-sm font-semibold text-ink">Bikram Singh</p>
          <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-brand"><BadgeCheck size={13} />Verified</p>
        </div>

        <div className="mt-4 text-center">
          <p className="text-xs font-medium text-ink-muted">Paper balance</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums text-ink">
            {formatMoney(11204.8)} <span className="text-xs text-profit">{formatPct(12.05)}</span>
          </p>
        </div>

        <nav className="mt-5 space-y-1">
          {PRIMARY.map(({ id, label, icon: Icon }) => {
            const active = id === page
            return (
              <button key={id} type="button" onClick={() => onNavigate(id)} aria-current={active ? "page" : undefined}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  active ? "bg-brand text-white shadow-brand" : "text-ink-muted hover:bg-canvas hover:text-ink"
                }`}>
                <Icon size={17} strokeWidth={1.8} />{label}
              </button>
            )
          })}
          <div className="my-3 border-t border-line/70" />
          {SECONDARY.map(({ label, icon: Icon }) => (
            <button key={label} type="button" className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-ink-muted hover:bg-canvas hover:text-ink">
              <Icon size={17} strokeWidth={1.8} />{label}
            </button>
          ))}
        </nav>

        <button type="button" className="mt-auto flex items-center justify-between rounded-2xl border border-line/70 bg-panel p-3 text-left shadow-card hover:border-brand/40">
          <span>
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">Ready for real trades?</span>
            <span className="block text-sm font-semibold text-ink">Connect Delta</span>
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#FCD86B] to-[#E9A93A] text-white shadow-sm"><Zap size={15} /></span>
        </button>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-center gap-3 pb-5 pt-1">
          <h1 className="text-[28px] font-semibold tracking-tight text-ink">{title}</h1>
          <div className="ml-auto flex items-center gap-1">
            <ModeBadge mode="PAPER" />
            <IconButton label="Search"><Search size={17} /></IconButton>
            <IconButton label="Notifications" dot><Bell size={17} /></IconButton>
            <select aria-label="Display currency" className="h-9 rounded-lg bg-transparent px-2 text-xs font-medium text-ink-muted hover:bg-panel focus:outline-none">
              <option>USD</option><option>INR</option>
            </select>
            <IconButton label="Sign out"><LogOut size={17} /></IconButton>
          </div>
        </header>
        {children}
      </div>
    </div>
  )
}

function IconButton({ label, dot, children }: { label: string; dot?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} className="relative flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-panel hover:text-ink">
      {children}
      {dot && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-live ring-2 ring-canvas" />}
    </button>
  )
}
