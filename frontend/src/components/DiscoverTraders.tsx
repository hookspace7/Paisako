import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, BadgeCheck, Flame, ShieldCheck, Target, Trophy, Users } from "lucide-react";
import { getDiscoverTraders, getFollowing, type RiskLevel, type TraderProfile } from "../api/social";
import { Avatar, Badge, CARD, EmptyState, Skeleton, Sparkline, buttonClass } from "./ui";
import { formatPct } from "../utils/format";

const SORT_OPTIONS = [
  ["NAME", "Name"],
  ["MOST_FOLLOWED", "Most followed"],
];
const RISK_OPTIONS = ["ALL", "LOW", "MEDIUM", "HIGH"];
const MARKET_OPTIONS = ["ALL", "CRYPTO", "FUTURES", "INTRADAY", "SWING"];

const RISK: Record<RiskLevel, { label: string; tone: string; at: number }> = {
  LOW: { label: "Low", tone: "text-profit", at: 18 },
  MEDIUM: { label: "Moderate", tone: "text-warn", at: 50 },
  HIGH: { label: "High", tone: "text-loss", at: 84 },
};

const FRESHNESS = { FRESH: "Current data", STALE: "Stale data", UNAVAILABLE: "No broker data" } as const;

function pct(value: number | null) {
  return value == null ? "N/A" : formatPct(value, { digits: 1 });
}

function toneClass(value: number | null) {
  if (value == null || value === 0) return "text-ink";
  return value > 0 ? "text-profit" : "text-loss";
}

const TINTS = {
  blue: { bg: "bg-tint-blue", chip: "bg-brand-soft text-brand" },
  violet: { bg: "bg-tint-violet", chip: "bg-[#EFE8FF] text-[#6E4BD8]" },
  green: { bg: "bg-tint-green", chip: "bg-profit-soft text-profit" },
  amber: { bg: "bg-tint-amber", chip: "bg-warn-soft text-warn" },
};

type TopCardSpec = {
  title: string;
  tint: keyof typeof TINTS;
  icon: ReactNode;
  column: string;
  pick: (t: TraderProfile) => number | null;
  order: "desc" | "asc";
  format: (value: number) => string;
};

const TOP_CARDS: TopCardSpec[] = [
  { title: "Top 5 by return", tint: "blue", icon: <Trophy size={16} />, column: "30d return", pick: (t) => t.performance.return30d, order: "desc", format: (v) => formatPct(v, { digits: 1 }) },
  { title: "Top 5 most followed", tint: "violet", icon: <Users size={16} />, column: "Followers", pick: (t) => t.followers, order: "desc", format: (v) => v.toLocaleString() },
  { title: "Top 5 lowest drawdown", tint: "green", icon: <ShieldCheck size={16} />, column: "Max DD", pick: (t) => (t.performance.maxDrawdown == null ? null : Math.abs(t.performance.maxDrawdown)), order: "asc", format: (v) => `${v.toFixed(1)}%` },
  { title: "Top 5 win rate", tint: "amber", icon: <Target size={16} />, column: "Win rate", pick: (t) => t.performance.winRate, order: "desc", format: (v) => `${v.toFixed(0)}%` },
];

function TopCard({ spec, traders }: { spec: TopCardSpec; traders: TraderProfile[] }) {
  const rows = traders
    .map((trader) => ({ trader, value: spec.pick(trader) }))
    .filter((row): row is { trader: TraderProfile; value: number } => row.value != null)
    .sort((a, b) => (spec.order === "desc" ? b.value - a.value : a.value - b.value))
    .slice(0, 5);
  return (
    <section className={`rounded-card border border-white p-5 shadow-card ring-1 ring-line/50 ${TINTS[spec.tint].bg}`}>
      <header className="flex items-center gap-3">
        <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${TINTS[spec.tint].chip}`}>{spec.icon}</span>
        <h2 className="text-[15px] font-semibold text-ink">{spec.title}</h2>
      </header>
      <div className="mt-4 flex justify-between text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">
        <span>Trader</span><span>{spec.column}</span>
      </div>
      {rows.length ? (
        <ul className="mt-2 space-y-3">
          {rows.map(({ trader, value }) => (
            <li key={trader.id}>
              <Link to={`/trader/${trader.username}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-0.5 transition-colors hover:bg-white/80">
                <Avatar name={trader.displayName} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">{trader.displayName}</span>
                  <span className="block truncate text-[11px] text-ink-subtle">@{trader.username}</span>
                </span>
                <span className={`text-[13px] font-semibold tabular-nums ${spec.column === "30d return" ? toneClass(value) : "text-ink"}`}>{spec.format(value)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-3 flex h-[140px] flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong/70 bg-white/60 px-4 text-center">
          <span className={`mb-2 flex h-8 w-8 items-center justify-center rounded-full ${TINTS[spec.tint].chip}`}>{spec.icon}</span>
          <p className="text-xs font-medium text-ink">Not enough broker data yet</p>
          <p className="mt-0.5 text-[11px] text-ink-subtle">Rankings appear once hosts sync history.</p>
        </div>
      )}
    </section>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <p className="mb-1.5 text-[11px] font-medium text-ink-subtle">{children}</p>;
}

function Meter({ value, max, tone = "bg-brand" }: { value: number; max: number; tone?: string }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-canvas">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.max(0, Math.min(100, (value / max) * 100))}%` }} />
    </div>
  );
}

function TraderRow({ trader, following }: { trader: TraderProfile; following: boolean }) {
  const p = trader.performance;
  const risk = RISK[trader.riskLevel] ?? RISK.MEDIUM;
  const drawdown = p.maxDrawdown == null ? null : Math.abs(p.maxDrawdown);
  const curve = p.daily.map((day) => day.equity).filter((value): value is number => value != null);
  return (
    <article className="grid grid-cols-2 gap-x-6 gap-y-5 rounded-card border border-white bg-card p-5 shadow-card ring-1 ring-line/50 transition duration-200 hover:-translate-y-0.5 hover:shadow-lift md:grid-cols-4 xl:grid-cols-[minmax(250px,1.6fr)_repeat(4,minmax(0,1fr))_minmax(130px,1fr)_minmax(150px,1fr)] xl:items-center">
      <div className="col-span-2 flex gap-3 md:col-span-4 xl:col-span-1">
        <Avatar name={trader.displayName} />
        <div className="min-w-0 flex-1">
          <Link to={`/trader/${trader.username}`} className="block truncate text-[15px] font-semibold text-ink hover:text-brand">{trader.displayName}</Link>
          <p className="truncate text-xs text-ink-subtle">@{trader.username}{trader.tradingStyle ? ` · ${trader.tradingStyle}` : ""}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {trader.brokerVerified ? <Badge tone="brand"><BadgeCheck size={11} />Broker verified</Badge> : <Badge>Unverified</Badge>}
            <Badge tone={p.dataQuality.freshness === "FRESH" ? "neutral" : "warn"}>{FRESHNESS[p.dataQuality.freshness]}</Badge>
            {following && <Badge tone="profit">Following</Badge>}
          </div>
        </div>
      </div>

      <div>
        <Label>30d return</Label>
        <p className={`text-[15px] font-semibold tabular-nums ${toneClass(p.return30d)}`}>{pct(p.return30d)}</p>
        <p className="mt-0.5 text-[11px] tabular-nums text-ink-subtle">12m <span className={toneClass(p.return1y)}>{pct(p.return1y)}</span></p>
      </div>

      <div>
        <Label>Win rate</Label>
        <p className="text-[15px] font-semibold tabular-nums text-ink">{p.winRate == null ? "N/A" : `${p.winRate.toFixed(0)}%`}</p>
        {p.winRate != null && <div className="mt-1.5"><Meter value={p.winRate} max={100} /></div>}
      </div>

      <div>
        <Label>Max drawdown</Label>
        <p className="text-[15px] font-semibold tabular-nums text-ink">{drawdown == null ? "N/A" : `${drawdown.toFixed(1)}%`}</p>
        {drawdown != null && <div className="mt-1.5"><Meter value={drawdown} max={30} tone={drawdown > 15 ? "bg-loss" : drawdown > 7 ? "bg-warn" : "bg-profit"} /></div>}
      </div>

      <div>
        <Label>Followers</Label>
        <p className="text-[15px] font-semibold tabular-nums text-ink">{trader.followers.toLocaleString()}</p>
        <p className="mt-0.5 text-[11px] text-ink-subtle">{p.totalTrades == null ? p.trackRecordLength : `${p.totalTrades} trades`}</p>
      </div>

      <div>
        <Label>Equity</Label>
        {curve.length > 1 ? <Sparkline data={curve} width={130} height={38} /> : <p className="text-xs text-ink-subtle">No history yet</p>}
        <p className="mt-0.5 truncate text-[11px] text-ink-subtle">{p.trackRecordLength}</p>
      </div>

      <div className="col-span-2 md:col-span-1">
        <Label>Risk · self-described</Label>
        <p className={`text-sm font-semibold ${risk.tone}`}>{risk.label}</p>
        <div className="relative mt-1.5 h-1.5 rounded-full bg-gradient-to-r from-profit via-line-strong to-loss">
          <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-ink shadow" style={{ left: `${risk.at}%` }} />
        </div>
        <div className="mt-3 flex gap-2">
          <Link to={`/trader/${trader.username}`} className={`${buttonClass("primary", "sm")} flex-1`}>View profile</Link>
          <Link to={`/trader/${trader.username}`} aria-label={`Open ${trader.displayName}`} className={buttonClass("secondary", "sm")}><ArrowUpRight size={14} /></Link>
        </div>
      </div>
    </article>
  );
}

const SELECT = "h-9 rounded-lg border border-line/70 bg-panel px-3 text-sm text-ink shadow-panel focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20";

export default function DiscoverTraders() {
  const [traders, setTraders] = useState<TraderProfile[]>([]);
  const [followed, setFollowed] = useState<string[]>([]);
  const [sort, setSort] = useState("NAME");
  const [risk, setRisk] = useState("ALL");
  const [market, setMarket] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const query = useMemo(
    () => ({ sort, risk: risk === "ALL" ? undefined : risk, market: market === "ALL" ? undefined : market }),
    [market, risk, sort],
  );

  useEffect(() => {
    getFollowing()
      .then((list) => setFollowed(list.map((trader) => trader.username)))
      .catch(() => setFollowed([]));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setMessage(null);
    getDiscoverTraders(query)
      .then((result) => { if (active) setTraders(result.traders); })
      .catch(() => {
        if (active) {
          setTraders([]);
          setMessage("Unable to load trader marketplace.");
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [query]);

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-[26px] border border-white bg-hero px-7 py-8 shadow-card ring-1 ring-line/40">
        <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full bg-[#BFE3FF]/70 blur-3xl" aria-hidden />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-[#E4D9FF]/60 blur-3xl" aria-hidden />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-xl">
            <h2 className="text-lg font-semibold text-ink">Try any trader risk-free with paper copy</h2>
            <p className="mt-1 text-sm text-ink-muted">Follow for free, paper-copy the next trades, and connect a broker only when the profile fits.</p>
          </div>
          {followed.length ? (
            <Link to="/my-hosts" className={buttonClass("primary")}>Continue with your traders<ArrowRight size={15} /></Link>
          ) : (
            <Link to="/paper-copy" className={buttonClass("primary")}><Flame size={15} />Start paper copy</Link>
          )}
        </div>
      </section>

      {!loading && traders.length > 0 && (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {TOP_CARDS.map((spec) => <TopCard key={spec.title} spec={spec} traders={traders} />)}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <h2 className="text-xl font-semibold text-ink">
          All traders {!loading && <span className="ml-1 text-sm font-medium text-ink-subtle">{traders.length}</span>}
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select aria-label="Risk" className={SELECT} value={risk} onChange={(e) => setRisk(e.target.value)}>
            {RISK_OPTIONS.map((o) => <option key={o} value={o}>{o === "ALL" ? "Any risk" : `${RISK[o as RiskLevel].label} risk`}</option>)}
          </select>
          <select aria-label="Market" className={SELECT} value={market} onChange={(e) => setMarket(e.target.value)}>
            {MARKET_OPTIONS.map((o) => <option key={o} value={o}>{o === "ALL" ? "All markets" : o.charAt(0) + o.slice(1).toLowerCase()}</option>)}
          </select>
          <select aria-label="Sort" className={SELECT} value={sort} onChange={(e) => setSort(e.target.value)}>
            {SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>Sort: {label}</option>)}
          </select>
        </div>
      </div>

      {message && (
        <div role="alert" className="rounded-xl border border-loss/20 bg-loss-soft px-4 py-3 text-sm text-loss">{message}</div>
      )}

      {loading ? (
        <div className="space-y-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`flex gap-4 p-5 ${CARD}`}>
              <Skeleton className="h-9 w-9 rounded-full" />
              <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/4" /><Skeleton className="h-3 w-1/3" /></div>
              <Skeleton className="h-8 w-28" />
            </div>
          ))}
        </div>
      ) : message ? null : !traders.length ? (
        <div className={CARD}>
          <EmptyState icon={<Users size={18} />} title="No public hosts match these filters">Try a different risk level or market.</EmptyState>
        </div>
      ) : (
        <div className="space-y-4">
          {traders.map((trader) => <TraderRow key={trader.id} trader={trader} following={followed.includes(trader.username)} />)}
        </div>
      )}
    </div>
  );
}
