import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getFollowing, type TraderProfile } from "../api/social";
import PageHeader from "./PageHeader";

const percentage = (value: number | null) =>
  value != null && Number.isFinite(value) ? `${value.toFixed(1)}%` : "N/A";

export default function MyHosts() {
  const [traders, setTraders] = useState<TraderProfile[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getFollowing()
      .then(setTraders)
      .catch(() => setTraders([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        step="follow"
        kicker="Watchlist"
        title="Followed hosts and copy readiness."
        subtitle="Following is free. Use this list to start paper copy, then connect a broker only if you want live mirroring."
        actions={
          <Link className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700" to="/discover">
            Find more hosts
          </Link>
        }
      />

      {loading ? (
        <div className="h-48 animate-pulse rounded-3xl border border-slate-200 bg-white" />
      ) : traders.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {traders.map((trader) => (
            <article className="rounded-2xl border border-slate-200 bg-white p-5" key={trader.id}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold text-slate-950">{trader.displayName}</h2>
                  <p className="mt-1 text-sm text-slate-500">{trader.tradingStyle}</p>
                </div>
                <p className="font-mono text-3xl font-semibold text-slate-950">{trader.score != null && Number.isFinite(trader.score) ? Math.round(trader.score) : "N/A"}</p>
              </div>
              <div className="mt-5 grid grid-cols-3 gap-3">
                <MiniMetric label="30D" value={percentage(trader.performance.return30d)} />
                <MiniMetric label="Drawdown" value={percentage(trader.performance.maxDrawdown)} />
                <MiniMetric label="Win rate" value={percentage(trader.performance.winRate)} />
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Link className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50" to={`/trader/${trader.username}`}>
                  View profile
                </Link>
                <Link className="rounded-xl bg-[#2F7BF5] px-3 py-2 text-sm font-semibold text-white hover:bg-[#0f4ad1]" to={`/dashboard?configure=${encodeURIComponent(trader.userId)}#copy-settings`}>
                  Configure copying
                </Link>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <h2 className="text-2xl font-semibold text-slate-950">No followed hosts yet</h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-slate-500">
            Start in Discover. Follow a host, inspect verified performance, then paper-copy without connecting a broker.
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <Link className="inline-flex rounded-xl bg-[#2F7BF5] px-4 py-2 text-sm font-semibold text-white" to="/discover">
              Discover traders
            </Link>
            <Link className="inline-flex rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700" to="/dashboard?role=subscriber">
              Sign up to follow
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
      <p className="font-mono text-sm font-semibold text-slate-950">{value}</p>
      <p className="mt-1 text-xs text-slate-500">{label}</p>
    </div>
  );
}
