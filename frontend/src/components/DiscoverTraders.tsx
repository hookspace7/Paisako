import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getDiscoverTraders, getFollowing, type TraderProfile } from "../api/social";
import PageHeader from "./PageHeader";

const SORT_OPTIONS = [
  ["NAME", "Name"],
  ["MOST_FOLLOWED", "Most followed"],
];

const RISK_OPTIONS = ["ALL", "LOW", "MEDIUM", "HIGH"];
const MARKET_OPTIONS = ["ALL", "CRYPTO", "FUTURES", "INTRADAY", "SWING"];

function pct(value: number | null) {
  if (value == null) return "N/A";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function riskClass(risk: string) {
  if (risk === "LOW") return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (risk === "HIGH") return "bg-red-50 text-red-700 border-red-200";
  return "bg-amber-50 text-amber-700 border-amber-200";
}

function TraderCard({
  trader,
  following,
}: {
  trader: TraderProfile;
  following: boolean;
}) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-[#145cff]/30 hover:shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#102033] text-sm font-semibold text-white">
            {trader.displayName
              .split(" ")
              .map((part) => part[0])
              .join("")
              .slice(0, 2)}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-slate-950">{trader.displayName}</h2>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                {trader.brokerVerified ? "Broker data verified" : "Unverified"}
              </span>
            </div>
            <p className="text-sm text-slate-500">{trader.tradingStyle}</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold text-slate-950">{trader.performance.dataQuality.freshness === "FRESH" ? "Current snapshot" : trader.performance.dataQuality.freshness === "STALE" ? "Stale snapshot" : "No broker data"}</p>
        </div>
      </div>

      <p className="mt-4 min-h-[44px] text-sm leading-6 text-slate-600">{trader.bio}</p>
      <p className="mt-2 text-xs text-slate-500">
        Source: {trader.performance.source === "DELTA_LIVE" ? "Delta broker" : "Unavailable"}
        {trader.performance.dataQuality.lastSyncedAt ? ` · Synced ${new Date(trader.performance.dataQuality.lastSyncedAt).toLocaleString()}` : ""}
      </p>
      <p className="mt-1 text-xs text-slate-500">{trader.performance.dataQuality.coverageNote}</p>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric label="30D return" value={pct(trader.performance.return30d)} />
        <Metric label="12M return" value={pct(trader.performance.return1y)} />
        <Metric label="Max DD" value={pct(trader.performance.maxDrawdown)} />
        <Metric label="Window win rate" value={pct(trader.performance.winRate)} />
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${riskClass(trader.riskLevel)}`}>
          {trader.riskLevel} risk (self-described)
        </span>
        {trader.markets.map((market) => (
          <span key={market} className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
            {market.toLowerCase()}
          </span>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
        <div className="text-sm text-slate-500">
          <span className="font-semibold text-slate-800">{trader.followers.toLocaleString()}</span> followers
          <span className="mx-2 text-slate-300">|</span>
          {trader.performance.trackRecordLength}
        </div>
        <div className="flex gap-2">
          <Link className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50" to={`/trader/${trader.username}`}>
            View profile
          </Link>
          {following && <span className="self-center text-xs font-semibold text-emerald-800">Subscribed</span>}
        </div>
      </div>
    </article>
  );
}

function Metric({ label, value, positive = false }: { label: string; value: string; positive?: boolean }) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
      <p className={`font-mono text-sm font-semibold ${positive ? "text-emerald-700" : "text-slate-900"}`}>{value}</p>
      <p className="mt-1 text-[11px] text-slate-500">{label}</p>
    </div>
  );
}

export default function DiscoverTraders() {
  const [traders, setTraders] = useState<TraderProfile[]>([]);
  const [followed, setFollowed] = useState<string[]>([]);
  const [sort, setSort] = useState("NAME");
  const [risk, setRisk] = useState("ALL");
  const [market, setMarket] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const query = useMemo(
    () => ({
      sort,
      risk: risk === "ALL" ? undefined : risk,
      market: market === "ALL" ? undefined : market,
    }),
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
      .then((result) => {
        if (active) setTraders(result.traders);
      })
      .catch(() => {
        if (active) {
          setTraders([]);
          setMessage("Unable to load trader marketplace.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query]);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        step="discover"
        kicker="Marketplace"
        title="Discover hosts and their broker records."
        subtitle="Follow for free, paper-copy the next trades, and connect a broker only when the profile fits."
        actions={
          followed.length ? (
            <Link className="rounded-xl bg-[#145cff] px-4 py-2.5 text-sm font-medium text-white" to="/my-hosts">
              Continue to My Hosts
            </Link>
          ) : null
        }
      />

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="grid gap-3 lg:grid-cols-[1fr_1fr_1.3fr]">
          <Segmented label="Risk" options={RISK_OPTIONS} value={risk} onChange={setRisk} />
          <Segmented label="Market" options={MARKET_OPTIONS} value={market} onChange={setMarket} />
          <label className="grid gap-2 text-sm font-medium text-slate-700">
            Sort
            <select className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-[#145cff]" value={sort} onChange={(event) => setSort(event.target.value)}>
              {SORT_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {message ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{message}</div> : null}

      {loading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="h-72 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : !traders.length ? (
        <p className="py-8 text-center text-sm text-slate-500">No public hosts match these filters.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {traders.map((trader) => (
            <TraderCard key={trader.id} trader={trader} following={followed.includes(trader.username)} />
          ))}
        </div>
      )}
    </div>
  );
}

function Segmented({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-slate-700">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={option}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              value === option ? "border-[#145cff] bg-[#145cff] text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
            onClick={() => onChange(option)}
            type="button"
          >
            {option.toLowerCase()}
          </button>
        ))}
      </div>
    </div>
  );
}
