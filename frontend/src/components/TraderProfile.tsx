import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useFollowerDesk } from "../hooks/useFollowerDesk";
import { followTrader, getFollowing, getTrader, type TraderProfile as TraderProfileType } from "../api/social";
import PageHeader from "./PageHeader";

const TABS = ["OVERVIEW", "PERFORMANCE", "STATISTICS", "ABOUT"];

function pct(value: number | null) {
  if (value == null) return "N/A";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function money(value: number | null, currency: string | null) {
  return value == null || !currency ? "N/A" : `${currency} ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function Stat({ label, value, tone = "neutral" }: { label: string; value: string; tone?: "neutral" | "good" | "bad" }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-red-700" : "text-slate-950";
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className={`font-mono text-xl font-semibold ${color}`}>{value}</p>
      <p className="mt-1 text-sm text-slate-500">{label}</p>
    </div>
  );
}

export default function TraderProfile() {
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuth();
  const { refresh: refreshSubscriptions } = useFollowerDesk();
  const [followBusy, setFollowBusy] = useState(false);
  const [followError, setFollowError] = useState<string | null>(null);
  const { username = "" } = useParams();
  const [trader, setTrader] = useState<TraderProfileType | null>(null);
  const [activeTab, setActiveTab] = useState("OVERVIEW");
  const [loading, setLoading] = useState(true);
  const [following, setFollowing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setTrader(null);
    setMessage(null);
    setFollowError(null);
    Promise.all([getTrader(username), getFollowing().catch(() => [])])
      .then(([result, hosts]) => {
        if (!active) return;
        setTrader(result);
        setFollowing(hosts.some((host) => host.username === username));
      })
      .catch(() => {
        if (active) setMessage("Trader profile could not be loaded.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username, isAuthenticated, user?.user_id]);

  const handleFollow = async () => {
    if (!trader || followBusy) return;
    if (!isAuthenticated) {
      navigate(`/dashboard?next=${encodeURIComponent(`/trader/${trader.username}`)}`);
      return;
    }
    setFollowBusy(true);
    setFollowError(null);
    try {
      const result = await followTrader(trader.username);
      setFollowing(true);
      void refreshSubscriptions();
      navigate(`/dashboard?configure=${encodeURIComponent(result.trader.userId)}#copy-settings`);
    } catch (err) {
      const ax = err as { response?: { data?: { detail?: string } } };
      setFollowError(ax.response?.data?.detail || "Could not follow this host. Please try again.");
    } finally {
      setFollowBusy(false);
    }
  };

  if (loading) return <div className="h-96 animate-pulse rounded-3xl border border-slate-200 bg-white" />;
  if (!trader) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-8">
        <p className="text-slate-700">{message || "Trader not found."}</p>
        <Link className="mt-4 inline-flex rounded-xl bg-[#2F7BF5] px-4 py-2 text-sm font-semibold text-white" to="/discover">
          Back to discover
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        step="follow"
        kicker="Host profile"
        title={trader.displayName}
        subtitle={`${trader.tradingStyle} · ${trader.markets.join(", ")}`}
        actions={
          <>
            {user?.role !== "host" && (
              isAuthenticated && user?.trading_mode !== "COPY" ? (
                <Link className="btn btn-primary" to={`/account?host=${encodeURIComponent(trader.username)}#account-preferences`}>Enable Copy Trading</Link>
              ) : following ? (
                <Link className="btn btn-primary" to={`/dashboard?configure=${encodeURIComponent(trader.userId)}#copy-settings`}>Configure copying</Link>
              ) : (
                <button className="btn btn-primary disabled:opacity-50" disabled={followBusy} onClick={handleFollow} type="button">
                  {followBusy ? "Subscribing…" : isAuthenticated ? "Subscribe to host" : "Sign in to subscribe"}
                </button>
              )
            )}
            <Link className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700" to="/discover">
              All hosts
            </Link>
          </>
        }
      />

      {user?.role !== "host" && <p className="text-sm text-slate-600">New subscriptions start with paper copying. To copy into your own Delta account, connect it and confirm Live in this host’s copy settings.</p>}
      <section className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm leading-6 text-slate-600">{trader.bio}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{trader.riskLevel} risk (self-described)</span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">{trader.brokerVerified ? "Broker data verified" : "Unverified"}</span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{trader.performance.trackRecordLength}</span>
          </div>
          <p className="mt-4 text-sm text-slate-500">{trader.performance.dataQuality.coverageNote}</p>
          <p className="mt-2 text-xs text-slate-500">
            Source: {trader.performance.source === "DELTA_LIVE" ? "Delta broker" : "Unavailable"}
            {trader.performance.dataQuality.lastSyncedAt ? ` · Synced ${new Date(trader.performance.dataQuality.lastSyncedAt).toLocaleString()}` : ""}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Observed wallet dates: {trader.performance.dataQuality.historyStart ? new Date(trader.performance.dataQuality.historyStart).toLocaleDateString() : "N/A"}
            {" to "}{trader.performance.dataQuality.historyEnd ? new Date(trader.performance.dataQuality.historyEnd).toLocaleDateString() : "N/A"}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-[#1B2540] p-5 text-white">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-400">Data freshness</p>
          <p className="mt-2 text-xl font-semibold">{trader.performance.dataQuality.freshness === "FRESH" ? "Current snapshot" : trader.performance.dataQuality.freshness === "STALE" ? "Stale snapshot" : "Unavailable"}</p>
          <p className="mt-2 text-xs text-slate-300">Current means synced within {trader.performance.dataQuality.freshnessThresholdSeconds / 60} minutes.</p>
          <p className="mt-3 text-sm text-slate-300">{trader.followers.toLocaleString()} followers</p>
        </div>
      </section>

      {followError ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{followError}</div> : null}
      {message ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{message}</div> : null}

      <nav className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2">
        {TABS.map((tab) => (
          <button
            className={`rounded-xl px-3 py-2 text-xs font-semibold ${activeTab === tab ? "bg-[#2F7BF5] text-white" : "text-slate-600 hover:bg-slate-50"}`}
            key={tab}
            onClick={() => setActiveTab(tab)}
            type="button"
          >
            {tab.toLowerCase()}
          </button>
        ))}
      </nav>

      {activeTab === "OVERVIEW" || activeTab === "PERFORMANCE" ? (
        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Stat label="30D return" value={pct(trader.performance.return30d)} />
          <Stat label="Max drawdown" value={pct(trader.performance.maxDrawdown)} />
          <Stat label="Window win rate" value={pct(trader.performance.winRate)} />
          <Stat label="Window profit factor" value={trader.performance.profitFactor?.toFixed(2) ?? "N/A"} />
        </section>
      ) : null}

      {(activeTab === "OVERVIEW" || activeTab === "PERFORMANCE") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-semibold text-slate-950">Recent daily observations</h2>
          <p className="text-sm text-slate-500">Up to 30 retained dates. Daily P&amp;L includes observed fees and funding; days may be partial. Returns require complete cashflow and equity history.</p>
          <div className="mt-5 overflow-x-auto">
            {trader.performance.daily.length ? (
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-slate-200 text-slate-500"><th className="py-3 pr-4">Date (UTC)</th><th className="px-2 text-right">Observed net P&amp;L</th><th className="pl-4 text-right">Equity snapshot</th></tr></thead>
                <tbody>{trader.performance.daily.slice(-30).map((day) => (
                  <tr key={day.date} className="border-b border-slate-100">
                    <td className="whitespace-nowrap py-3 pr-4">{day.date}</td>
                    <td className="px-2 text-right">{money(day.netPnl, trader.performance.currency)}</td>
                    <td className="pl-4 text-right">{money(day.equity, trader.performance.currency)}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p className="py-6 text-sm text-slate-500">No daily broker observations available.</p>}
          </div>
        </section>
      )}

      {(activeTab === "OVERVIEW" || activeTab === "STATISTICS") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-semibold text-slate-950">Statistics</h2>
          <p className="mt-1 text-sm text-slate-500">Latest observed wallet window. Outcomes are cashflow records, not necessarily complete round-trip trades. Matched fees may be incomplete.</p>
          <div className="mt-5 grid gap-3 text-sm md:grid-cols-2">
            <Row label="Closed outcomes" value={trader.performance.totalTrades?.toLocaleString() ?? "N/A"} />
            <Row label="Winning outcomes" value={trader.performance.winningTrades?.toLocaleString() ?? "N/A"} />
            <Row label="Losing outcomes" value={trader.performance.losingTrades?.toLocaleString() ?? "N/A"} />
            <Row label="Average winner" value={money(trader.performance.averageWinner, trader.performance.currency)} />
            <Row label="Average loser" value={money(trader.performance.averageLoser, trader.performance.currency)} />
            <Row label="Average duration" value={trader.performance.averageDuration ?? "N/A"} />
            <Row label="Average risk" value={pct(trader.performance.averageRisk)} />
            <Row label="Gross realized P&L" value={money(trader.performance.totalRealizedPnl, trader.performance.currency)} />
          </div>
        </section>
      )}

      {activeTab === "ABOUT" && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-semibold text-slate-950">About this host</h2>
          <p className="mt-3 text-sm leading-6 text-slate-600">{trader.bio}</p>
          <div className="mt-5 grid gap-3 text-sm md:grid-cols-2">
            <Row label="Experience" value={trader.tradingExperience} />
            <Row label="Style" value={trader.tradingStyle} />
            <Row label="Risk" value={trader.riskLevel} />
            <Row label="Markets" value={trader.markets.join(", ")} />
          </div>
        </section>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3 last:border-0 last:pb-0">
      <span className="text-slate-500">{label}</span>
      <span className="font-medium text-slate-900">{value}</span>
    </div>
  );
}
