import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { getFollowing, getTrader, startPaperCopy as persistPaperCopy, type TraderProfile } from "../api/social";
import { useAuth } from "../hooks/useAuth";
import { savePaperCopySession } from "../journey";
import PageHeader from "./PageHeader";

export default function PaperCopy() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const [searchParams] = useSearchParams();
  const host = searchParams.get("host");
  const [selected, setSelected] = useState<TraderProfile | null>(null);
  const [following, setFollowing] = useState<TraderProfile[]>([]);
  const [capital, setCapital] = useState(100000);
  const [risk, setRisk] = useState(1);
  const [leverage, setLeverage] = useState(3);
  const [starting, setStarting] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getFollowing().then(setFollowing).catch(() => setFollowing([]));
  }, []);

  useEffect(() => {
    if (!host) return;
    getTrader(host).then(setSelected).catch(() => setSelected(null));
  }, [host]);

  const startPaperCopy = async () => {
    if (!selected || starting) return;
    setError(null);
    if (!isAuthenticated) {
      navigate(`/dashboard?next=${encodeURIComponent(`/paper-copy?host=${selected.username}`)}`);
      return;
    }
    if (!Number.isFinite(capital) || capital <= 0 || !Number.isFinite(risk) || risk <= 0 || risk > 100 || !Number.isFinite(leverage) || leverage < 1 || leverage > 100) {
      setError("Enter positive capital, risk between 0 and 100%, and leverage from 1 to 100.");
      return;
    }
    setStarting(true);
    try {
      await persistPaperCopy({ host: selected.username, capital, risk, leverage });
      savePaperCopySession({ host: selected.username, displayName: selected.displayName, capital, risk, leverage, durationDays: 0, startedAt: new Date().toISOString() });
      setStarted(true);
      navigate("/dashboard");
    } catch (err) {
      const ax = err as { response?: { data?: { detail?: string } }; message?: string };
      const detail = ax.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "Could not start paper copy. Check your values and try again.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        step="paper"
        kicker="Simulation"
        title="Test a host with virtual capital before connecting a broker."
        subtitle="No broker connection required. Paper copy stays available until you pause it in your subscriber desk."
      />

      <div className="grid gap-4 lg:grid-cols-[0.9fr_1.1fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-xl font-semibold text-slate-950">Start paper copy</h2>
          <div className="mt-5 space-y-4">
            <label className="grid gap-2 text-sm font-medium text-slate-700">
              Host
              <select
                className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#145cff]"
                value={selected?.username || ""}
                onChange={(event) => getTrader(event.target.value).then(setSelected).catch(() => setError("Could not load this host. Please try again."))}
              >
                <option value="" disabled>
                  Select a followed host
                </option>
                {selected ? <option value={selected.username}>{selected.displayName}</option> : null}
                {following
                  .filter((trader) => trader.username !== selected?.username)
                  .map((trader) => (
                    <option key={trader.username} value={trader.username}>
                      {trader.displayName}
                    </option>
                  ))}
              </select>
            </label>

            {!following.length && !selected ? (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Follow a host in Discover first, then come back to size the paper account.
              </p>
            ) : null}

            <NumberField label="Virtual capital" value={capital} onChange={setCapital} prefix="₹" />
            <NumberField label="Risk per trade" value={risk} onChange={setRisk} suffix="%" step={0.25} />
            <NumberField label="Maximum leverage" value={leverage} onChange={setLeverage} suffix="x" step={0.5} />

            <p className="text-sm text-slate-500">No fixed trial period. Test as long as you need and pause from your subscriber desk.</p>

            <button
              className="w-full rounded-xl bg-[#145cff] px-4 py-3 text-sm font-semibold text-white hover:bg-[#0f4ad1] disabled:cursor-not-allowed disabled:bg-slate-300"
              disabled={!selected || starting}
              onClick={startPaperCopy}
              type="button"
            >
              {starting ? "Starting..." : started ? "Paper copy started" : "Start paper copy"}
            </button>
            {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-950">Paper portfolio preview</h2>
              <p className="mt-1 text-sm text-slate-500">
                {selected ? `Using ${selected.displayName}'s trade profile.` : "Select a host to preview paper-copy assumptions."}
              </p>
            </div>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600">Simulation</span>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <PreviewMetric label="Starting capital" value={`₹${capital.toLocaleString("en-IN")}`} />
            <PreviewMetric label="Starting balance" value={`₹${capital.toLocaleString("en-IN")}`} />
            <PreviewMetric label="Duration" value="Until paused" />
            <PreviewMetric label="Execution" value="Paper only" />
            <PreviewMetric label="Risk per trade" value={`${risk.toFixed(2)}%`} />
            <PreviewMetric label="Max leverage" value={`${leverage.toFixed(1)}x`} />
          </div>

          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-600">
            Starting follows this host and enables paper copying. New fills appear in your subscriber desk. Choose manual or automatic mode and contracts per fill there. Capital, risk and leverage here are saved simulation preferences, not live order limits.
          </div>

          <div className="mt-5">
            <Link className="text-sm font-semibold text-[#145cff] hover:underline" to="/discover">
              Browse more hosts
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  prefix,
  suffix,
  step = 1000,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  prefix?: string;
  suffix?: string;
  step?: number;
}) {
  return (
    <label className="grid gap-2 text-sm font-medium text-slate-700">
      {label}
      <div className="flex h-11 items-center rounded-xl border border-slate-200 bg-white px-3 focus-within:border-[#145cff]">
        {prefix ? <span className="text-slate-400">{prefix}</span> : null}
        <input
          className="min-w-0 flex-1 bg-transparent px-2 text-sm text-slate-900 outline-none"
          min={0}
          onChange={(event) => onChange(Number(event.target.value))}
          step={step}
          type="number"
          value={value}
        />
        {suffix ? <span className="text-slate-400">{suffix}</span> : null}
      </div>
    </label>
  );
}

function PreviewMetric({ label, value, good = false }: { label: string; value: string; good?: boolean }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <p className={`font-mono text-xl font-semibold ${good ? "text-emerald-700" : "text-slate-950"}`}>{value}</p>
      <p className="mt-1 text-sm text-slate-500">{label}</p>
    </div>
  );
}
