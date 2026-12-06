import { useState, type ReactNode } from "react"
import { ArrowUpRight, BadgeCheck, Copy, Flame, Search, SlidersHorizontal, Star, TrendingDown, TrendingUp, Trophy, Users } from "lucide-react"
import { Avatar, Badge, Button, Sparkline } from "../ui"
import { formatMoney, formatPct } from "../../utils/format"

type TopRow = { name: string; sub: string; value: string; change: number; period: string }

const TOP_CARDS: { title: string; icon: ReactNode; left: string; right: string; rows: TopRow[]; market?: boolean }[] = [
  {
    title: "Top 5 by return", icon: <Trophy size={16} />, left: "Trader", right: "30d return",
    rows: [
      { name: "Arjun Mehta", sub: "@arjun", value: "+18.4%", change: 4.1, period: "7d" },
      { name: "Kavya Rao", sub: "@kavya", value: "+15.2%", change: 2.7, period: "7d" },
      { name: "Rohan Das", sub: "@rohand", value: "+12.9%", change: -0.8, period: "7d" },
      { name: "Meera Iyer", sub: "@meera", value: "+11.3%", change: 1.9, period: "7d" },
      { name: "Vikram Shah", sub: "@vik", value: "+9.8%", change: 3.2, period: "7d" },
    ],
  },
  {
    title: "Top 5 most copied", icon: <Users size={16} />, left: "Trader", right: "Copiers",
    rows: [
      { name: "Kavya Rao", sub: "@kavya", value: "1,284", change: 12.4, period: "30d" },
      { name: "Arjun Mehta", sub: "@arjun", value: "962", change: 8.1, period: "30d" },
      { name: "Neha Kapoor", sub: "@nehak", value: "741", change: -2.3, period: "30d" },
      { name: "Sameer Khan", sub: "@sameer", value: "508", change: 5.6, period: "30d" },
      { name: "Meera Iyer", sub: "@meera", value: "377", change: 9.9, period: "30d" },
    ],
  },
  {
    title: "Top 5 gainers", icon: <TrendingUp size={16} />, left: "Market", right: "24h", market: true,
    rows: [
      { name: "SOLUSD", sub: "Solana perp", value: "$241.90", change: 6.42, period: "24h" },
      { name: "BTCUSD", sub: "Bitcoin perp", value: "$97,418", change: 1.21, period: "24h" },
      { name: "XAUTUSD", sub: "Gold perp", value: "$2,654.0", change: 0.92, period: "24h" },
      { name: "AVAXUSD", sub: "Avalanche perp", value: "$42.18", change: 0.74, period: "24h" },
      { name: "LINKUSD", sub: "Chainlink perp", value: "$18.02", change: 0.51, period: "24h" },
    ],
  },
  {
    title: "Top 5 losers", icon: <TrendingDown size={16} />, left: "Market", right: "24h", market: true,
    rows: [
      { name: "DOGEUSD", sub: "Dogecoin perp", value: "$0.3912", change: -5.18, period: "24h" },
      { name: "ARBUSD", sub: "Arbitrum perp", value: "$0.8420", change: -3.94, period: "24h" },
      { name: "ETHUSD", sub: "Ethereum perp", value: "$3,621.2", change: -0.41, period: "24h" },
      { name: "XRPUSD", sub: "XRP perp", value: "$2.214", change: -0.38, period: "24h" },
      { name: "ADAUSD", sub: "Cardano perp", value: "$1.012", change: -0.22, period: "24h" },
    ],
  },
]

type Risk = "Low" | "Moderate" | "High"
type Trader = {
  name: string; handle: string; rank: number; market: string; watchers: number
  ret30: number; ret7: number; winRate: number; trades: number; avgHold: string
  copiers: number; live: number; paper: number; maxDd: number; ddLimit: number
  aum: number; curve: number[]; risk: Risk; riskScore: number
}

const TRADERS: Trader[] = [
  { name: "Arjun Mehta", handle: "arjun", rank: 1, market: "Crypto perps", watchers: 3994, ret30: 18.4, ret7: 4.1, winRate: 62, trades: 148, avgHold: "6h", copiers: 962, live: 214, paper: 748, maxDd: 7.2, ddLimit: 20, aum: 412300, curve: [10, 11, 10.6, 12, 12.4, 12.1, 13.5, 14, 13.6, 15.2, 16, 15.8, 17.1], risk: "Moderate", riskScore: 48 },
  { name: "Kavya Rao", handle: "kavya", rank: 2, market: "Gold & BTC", watchers: 2787, ret30: 15.2, ret7: 2.7, winRate: 71, trades: 64, avgHold: "2d", copiers: 1284, live: 402, paper: 882, maxDd: 4.1, ddLimit: 20, aum: 688900, curve: [10, 10.4, 10.9, 11.1, 11.6, 11.4, 12, 12.6, 12.9, 13.2, 13.8, 14.1, 14.6], risk: "Low", riskScore: 22 },
  { name: "Rohan Das", handle: "rohand", rank: 3, market: "Altcoin perps", watchers: 1774, ret30: 12.9, ret7: -0.8, winRate: 54, trades: 311, avgHold: "40m", copiers: 289, live: 51, paper: 238, maxDd: 16.8, ddLimit: 20, aum: 98400, curve: [10, 12, 9.8, 13, 11.5, 14.2, 12.6, 15, 13.1, 14.8, 12.9, 15.6, 14.9], risk: "High", riskScore: 82 },
  { name: "Neha Kapoor", handle: "nehak", rank: 4, market: "ETH & SOL", watchers: 2694, ret30: -2.1, ret7: -0.9, winRate: 48, trades: 97, avgHold: "9h", copiers: 741, live: 160, paper: 581, maxDd: 9.6, ddLimit: 20, aum: 251700, curve: [10, 10.6, 11.2, 10.9, 10.4, 10.8, 10.1, 9.9, 10.3, 9.7, 9.9, 9.6, 9.8], risk: "Moderate", riskScore: 55 },
]

const RISK_TONE: Record<Risk, string> = { Low: "text-profit", Moderate: "text-warn", High: "text-loss" }

function TopCard({ card }: { card: (typeof TOP_CARDS)[number] }) {
  return (
    <section className="rounded-2xl border border-line/70 bg-panel p-5 shadow-card">
      <header className="flex items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-canvas text-ink-muted">{card.icon}</span>
        <h2 className="text-[15px] font-semibold text-ink">{card.title}</h2>
      </header>
      <div className="mt-4 flex justify-between text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">
        <span>{card.left}</span><span>{card.right}</span>
      </div>
      <ul className="mt-2 space-y-3">
        {card.rows.map((row) => (
          <li key={row.name} className="flex items-center gap-3">
            {card.market
              ? <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-bold text-white">{row.name.slice(0, 1)}</span>
              : <Avatar name={row.name} size="sm" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink">{row.name}</p>
              <p className="truncate text-[11px] text-ink-subtle">{row.sub}</p>
            </div>
            <div className="text-right">
              <p className="text-[13px] font-semibold tabular-nums text-ink">{row.value}</p>
              <p className="text-[11px] tabular-nums">
                <span className="mr-1.5 text-ink-subtle">{row.period}</span>
                <span className={row.change >= 0 ? "text-profit" : "text-loss"}>{formatPct(row.change)}</span>
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Label({ children }: { children: ReactNode }) {
  return <p className="mb-1.5 text-[11px] font-medium text-ink-subtle">{children}</p>
}

function Meter({ value, max, tone = "bg-brand" }: { value: number; max: number; tone?: string }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-canvas">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
    </div>
  )
}

function TraderRow({ t }: { t: Trader }) {
  const [starred, setStarred] = useState(t.rank === 1)
  return (
    <article className="grid grid-cols-2 gap-x-6 gap-y-5 rounded-2xl border border-line/70 bg-panel p-5 shadow-card md:grid-cols-4 xl:grid-cols-[minmax(250px,1.5fr)_repeat(4,minmax(0,1fr))_minmax(130px,1fr)_minmax(140px,1fr)] xl:items-center">
      <div className="col-span-2 flex gap-3 md:col-span-4 xl:col-span-1">
        <button type="button" aria-label={starred ? "Remove from watchlist" : "Add to watchlist"} aria-pressed={starred} onClick={() => setStarred(!starred)}
          className={`self-start pt-2.5 ${starred ? "text-warn" : "text-ink-subtle hover:text-ink"}`}>
          <Star size={15} fill={starred ? "currentColor" : "none"} />
        </button>
        <Avatar name={t.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-ink">{t.name}</p>
          <p className="truncate text-xs text-ink-subtle">@{t.handle} · {t.market}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge>#{t.rank}</Badge>
            <Badge tone="brand"><BadgeCheck size={11} />Verified</Badge>
          </div>
          <div className="mt-3 flex items-center gap-2 whitespace-nowrap text-[11px] text-ink-subtle">
            <span>Max DD <span className="text-ink">{t.maxDd}%</span></span>
            <div className="w-20 shrink-0"><Meter value={t.maxDd} max={t.ddLimit} tone={t.maxDd > 12 ? "bg-loss" : t.maxDd > 6 ? "bg-warn" : "bg-profit"} /></div>
            <span>of {t.ddLimit}%</span>
          </div>
        </div>
      </div>

      <div>
        <Label>30d return</Label>
        <p className={`text-[15px] font-semibold tabular-nums ${t.ret30 >= 0 ? "text-profit" : "text-loss"}`}>{formatPct(t.ret30)}</p>
        <p className="mt-0.5 text-[11px] tabular-nums text-ink-subtle">7d <span className={t.ret7 >= 0 ? "text-profit" : "text-loss"}>{formatPct(t.ret7)}</span></p>
      </div>

      <div>
        <Label>Win rate</Label>
        <p className="text-[15px] font-semibold tabular-nums text-ink">{t.winRate}%</p>
        <div className="mt-1.5"><Meter value={t.winRate} max={100} /></div>
      </div>

      <div>
        <Label>Activity</Label>
        <p className="text-[15px] font-semibold tabular-nums text-ink">{t.trades} <span className="text-xs font-normal text-ink-subtle">trades</span></p>
        <p className="mt-0.5 text-[11px] text-ink-subtle">Avg hold {t.avgHold}</p>
      </div>

      <div>
        <Label>Copiers</Label>
        <p className="text-[15px] font-semibold tabular-nums text-ink">{t.copiers.toLocaleString()}</p>
        <p className="mt-0.5 text-[11px] tabular-nums text-ink-subtle"><span className="text-live">{t.live} live</span> · {t.paper} paper</p>
      </div>

      <div>
        <Label>Equity · 90d</Label>
        <Sparkline data={t.curve} width={130} height={38} />
        <p className="mt-0.5 text-[11px] text-ink-subtle">AUM {formatMoney(t.aum, "USD", { digits: 0 })}</p>
      </div>

      <div className="col-span-2 md:col-span-1">
        <Label>Risk</Label>
        <p className={`text-sm font-semibold ${RISK_TONE[t.risk]}`}>{t.risk}</p>
        <div className="relative mt-1.5 h-1.5 rounded-full bg-gradient-to-r from-profit via-line-strong to-loss">
          <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-ink shadow" style={{ left: `${t.riskScore}%` }} />
        </div>
        <div className="mt-3 flex gap-2">
          <Button size="sm" icon={<Copy size={13} />} className="flex-1">Copy</Button>
          <Button size="sm" variant="secondary" aria-label={`View ${t.name}`}><ArrowUpRight size={14} /></Button>
        </div>
      </div>
    </article>
  )
}

export default function TradersMock() {
  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#D6E8FF] via-[#E4F0FF] to-[#EEF7FF] px-7 py-7 shadow-card">
        <div className="pointer-events-none absolute -right-10 -top-16 h-56 w-56 rounded-full bg-[#BFE3FF]/60 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-xl">
            <h2 className="text-lg font-semibold text-ink">Try any trader risk-free with paper copy</h2>
            <p className="mt-1 text-sm text-ink-muted">Copy simulated trades for 14 days, compare your results with the host, then connect Delta when you are ready to go live.</p>
          </div>
          <Button icon={<Flame size={15} />}>Start paper copy</Button>
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        {TOP_CARDS.map((card) => <TopCard key={card.title} card={card} />)}
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <h2 className="text-xl font-semibold text-ink">All traders</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
            <input aria-label="Search traders" placeholder="Search by name or market" className="h-9 w-56 rounded-lg border border-line/70 bg-panel pl-8 pr-3 text-sm shadow-panel placeholder:text-ink-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
          </div>
          <select aria-label="Sort traders" className="h-9 rounded-lg border border-line/70 bg-panel px-3 text-sm text-ink shadow-panel focus:outline-none">
            <option>Sort: Risk-adjusted</option><option>30d return</option><option>Most copied</option><option>Lowest drawdown</option>
          </select>
          <Button size="sm" variant="secondary" icon={<SlidersHorizontal size={14} />} className="h-9">Filters</Button>
        </div>
      </div>

      <div className="space-y-4">
        {TRADERS.map((t) => <TraderRow key={t.handle} t={t} />)}
      </div>
    </div>
  )
}
