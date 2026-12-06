import { ArrowRight, Check, Pause, Settings2, Users } from "lucide-react"
import { Alert, Avatar, Badge, Button, DataTable, ModeBadge, Panel, Stat, type Column } from "../ui"
import { formatMoney, formatPct, toneOf } from "../../utils/format"

const JOURNEY = [
  { label: "Discover", state: "done" },
  { label: "Follow", state: "done" },
  { label: "Paper copy", state: "current" },
  { label: "Connect broker", state: "todo" },
  { label: "Go live", state: "todo" },
] as const

const HOSTS = [
  { name: "Arjun Mehta", handle: "arjun", sizing: "Match host fill", limit: 8, status: "Automatic", pnl: 412.4, pct: 4.12 },
  { name: "Neha Kapoor", handle: "nehak", sizing: "2 contracts", limit: 5, status: "Manual approval", pnl: -86.1, pct: -0.86 },
]

const TIMELINE = [
  { step: "Host filled", detail: "Arjun bought 0.05 BTCUSD @ 97,412.0", time: "14:02:11" },
  { step: "Received", detail: "Signal arrived 0.8s after host fill", time: "14:02:12" },
  { step: "Risk checked", detail: "Within daily limit · 3 of 8 orders used", time: "14:02:12" },
  { step: "Simulated fill", detail: "0.05 BTCUSD @ 97,418.5 · slippage +6.5", time: "14:02:13" },
]

type Trade = { id: string; time: string; host: string; symbol: string; side: "BUY" | "SELL"; qty: string; price: number; pnl: number | null; skipped?: boolean }

const TRADES: Trade[] = [
  { id: "1", time: "14:02", host: "Arjun Mehta", symbol: "BTCUSD", side: "BUY", qty: "0.05", price: 97418.5, pnl: null },
  { id: "2", time: "12:47", host: "Neha Kapoor", symbol: "ETHUSD", side: "SELL", qty: "2", price: 3621.2, pnl: -86.1 },
  { id: "3", time: "11:15", host: "Arjun Mehta", symbol: "SOLUSD", side: "BUY", qty: "—", price: 241.9, pnl: null, skipped: true },
  { id: "4", time: "09:30", host: "Arjun Mehta", symbol: "XAUTUSD", side: "SELL", qty: "1", price: 2654.0, pnl: 498.5 },
]

const COLUMNS: Column<Trade>[] = [
  { key: "time", header: "Time", render: (t) => <span className="tabular-nums text-ink-muted">{t.time}</span> },
  { key: "host", header: "Trader", render: (t) => t.host },
  { key: "symbol", header: "Market", render: (t) => <span className="font-medium">{t.symbol}</span> },
  { key: "side", header: "Side", render: (t) => <Badge tone={t.side === "BUY" ? "profit" : "loss"}>{t.side}</Badge> },
  { key: "qty", header: "Qty", align: "right", render: (t) => t.qty },
  { key: "price", header: "Price", align: "right", render: (t) => formatMoney(t.price) },
  {
    key: "pnl", header: "P&L", align: "right",
    render: (t) => t.pnl === null ? <span className="text-ink-subtle">—</span> : <span className={t.pnl >= 0 ? "text-profit" : "text-loss"}>{formatMoney(t.pnl, "USD", { signed: true })}</span>,
  },
  { key: "status", header: "Status", render: (t) => t.skipped ? <Badge tone="warn">Skipped · limit</Badge> : <Badge>Filled</Badge> },
]

export default function HomeMock() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-ink-muted">You're copying 2 traders in paper mode. No real money is at risk.</p>
        <Button icon={<Users size={16} />}>Find traders</Button>
      </div>

      <ol className="flex flex-wrap items-center gap-2 rounded-2xl border border-line/70 bg-panel px-5 py-4 shadow-card">
        {JOURNEY.map((s, i) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${
              s.state === "done" ? "bg-brand text-white" : s.state === "current" ? "bg-brand-soft text-brand ring-2 ring-brand" : "bg-canvas text-ink-subtle"
            }`}>{s.state === "done" ? <Check size={12} strokeWidth={3} /> : i + 1}</span>
            <span className={`text-sm ${s.state === "todo" ? "text-ink-subtle" : "font-medium text-ink"}`}>{s.label}</span>
            {i < JOURNEY.length - 1 && <span className="mx-1 hidden h-px w-8 bg-line sm:block" aria-hidden />}
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        {[
          <Stat key="a" label="Paper capital" value={formatMoney(10000)} hint="Across 2 traders" />,
          <Stat key="b" label="Today" value={formatMoney(326.3, "USD", { signed: true })} tone="profit" hint={formatPct(3.26)} />,
          <Stat key="c" label="Since start" value={formatMoney(1204.8, "USD", { signed: true })} tone={toneOf(1204.8)} hint="12 days" />,
          <Stat key="d" label="Open positions" value="3" hint="1 pending approval" />,
        ].map((stat) => <div key={stat.key} className="rounded-2xl border border-line/70 bg-panel p-5 shadow-card">{stat}</div>)}
      </div>

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel className="xl:col-span-3" title="Traders you copy" description="Rules apply to future host fills only" padded={false}
          actions={<Button size="sm" variant="ghost" icon={<Pause size={14} />}>Pause all</Button>}>
          <ul className="divide-y divide-line/70">
            {HOSTS.map((h) => (
              <li key={h.handle} className="flex items-center gap-4 px-5 py-4">
                <Avatar name={h.name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-semibold">{h.name}</p>
                    <ModeBadge mode="PAPER" />
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">{h.sizing} · up to {h.limit} orders/day · {h.status}</p>
                </div>
                <div className="text-right">
                  <p className={`text-sm font-semibold tabular-nums ${h.pnl >= 0 ? "text-profit" : "text-loss"}`}>{formatMoney(h.pnl, "USD", { signed: true })}</p>
                  <p className="text-xs tabular-nums text-ink-subtle">{formatPct(h.pct)}</p>
                </div>
                <Button size="sm" variant="secondary" icon={<Settings2 size={14} />} aria-label={`Configure ${h.name}`}><span className="hidden sm:inline">Configure</span></Button>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel className="xl:col-span-2" title="Latest copy" description="Arjun Mehta · BTCUSD">
          <ol className="relative space-y-4 border-l border-line pl-5">
            {TIMELINE.map((t) => (
              <li key={t.step} className="relative">
                <span className="absolute -left-[27px] top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-profit text-white ring-4 ring-panel">
                  <Check size={9} strokeWidth={3} />
                </span>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-medium">{t.step}</p>
                  <span className="text-[11px] tabular-nums text-ink-subtle">{t.time}</span>
                </div>
                <p className="text-xs text-ink-muted">{t.detail}</p>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <Alert tone="warn" title="1 trade skipped today" action={<Button size="sm" variant="ghost">Review</Button>}>
        Arjun's SOLUSD entry at 11:15 was not copied because your daily order limit (8) was reached. Skipping is a safety outcome, not an error.
      </Alert>

      <Panel title="Today's trades" padded={false} actions={<Button size="sm" variant="ghost">View all <ArrowRight size={14} /></Button>}>
        <DataTable columns={COLUMNS} rows={TRADES} rowKey={(t) => t.id} />
      </Panel>
    </div>
  )
}
