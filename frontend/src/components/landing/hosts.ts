import type { TraderProfile } from "../../api/social"

export interface HostSummary {
  name: string
  handle: string
  style: string
  winRate: number | null
  trades: number | null
  followers: number
  maxDrawdown: number | null
  return30d: number | null
  equity: number[]
  verified: boolean
  source: string
  freshness: "FRESH" | "STALE" | "UNAVAILABLE"
  lastSyncedAt: string | null
  sample: boolean
}

export const SAMPLE_HOST: HostSummary = {
  name: "Aarav Mehta",
  handle: "aarav.trades",
  style: "BTC and ETH swing",
  winRate: 57.4,
  trades: 186,
  followers: 38,
  maxDrawdown: -8.6,
  return30d: 4.3,
  equity: [100, 101.2, 100.6, 102.4, 103.1, 102.2, 104.6, 105.3, 104.1, 106.8, 107.4, 106.2, 108.9, 110.2, 109.4, 111.7],
  verified: true,
  source: "DELTA_LIVE",
  freshness: "FRESH",
  lastSyncedAt: null,
  sample: true,
}

export const SAMPLE_HOSTS: HostSummary[] = [
  SAMPLE_HOST,
  { ...SAMPLE_HOST, name: "Meera Iyer", handle: "meera.iyer", style: "ETH intraday", winRate: 51.8, trades: 342, followers: 21, equity: [100, 99.1, 100.4, 101.8, 100.9, 102.6, 103.4, 102.8, 104.9] },
  { ...SAMPLE_HOST, name: "Kabir Sethi", handle: "kabir.s", style: "Futures momentum", winRate: 46.2, trades: 97, followers: 12, verified: false, equity: [100, 101.6, 99.8, 98.7, 100.2, 99.4, 101.1, 100.3, 99.6] },
]

export function toHostSummary(trader: TraderProfile): HostSummary {
  const p = trader.performance
  return {
    name: trader.displayName || trader.username,
    handle: trader.username,
    style: trader.tradingStyle || "Trader",
    winRate: p.winRate,
    trades: p.totalTrades,
    followers: trader.followers,
    maxDrawdown: p.maxDrawdown,
    return30d: p.return30d,
    equity: p.daily.map((day) => day.equity).filter((value): value is number => value != null),
    verified: trader.brokerVerified,
    source: p.source,
    freshness: p.dataQuality.freshness,
    lastSyncedAt: p.dataQuality.lastSyncedAt,
    sample: false,
  }
}

export function pickFeatured(hosts: HostSummary[]) {
  return hosts.find((host) => host.verified && host.freshness === "FRESH" && host.equity.length > 1) ?? SAMPLE_HOST
}

export const SOURCE_LABEL: Record<string, string> = {
  DELTA_LIVE: "Delta live record",
  PAPER: "Paper record",
  BACKTEST: "Backtest",
  DEMO: "Demo data",
  UNAVAILABLE: "No record yet",
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" })

export function syncedLabel(host: HostSummary) {
  if (host.sample) return "Synced 3 minutes ago"
  if (!host.lastSyncedAt) return "Not synced yet"
  const minutes = Math.round((new Date(host.lastSyncedAt).getTime() - Date.now()) / 60000)
  if (minutes > -60) return `Synced ${relative.format(minutes, "minute")}`
  if (minutes > -1440) return `Synced ${relative.format(Math.round(minutes / 60), "hour")}`
  return `Synced ${relative.format(Math.round(minutes / 1440), "day")}`
}

export const pct = (value: number | null, digits = 1) => (value == null ? "N/A" : `${value.toFixed(digits)}%`)
