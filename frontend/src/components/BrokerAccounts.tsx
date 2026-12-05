import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getAuthConfig, loginWithDelta } from "../api/auth";
import { getBrokerCatalog, type BrokerCatalogItem } from "../api/social";
import { useAuth } from "../hooks/useAuth";
import PageHeader from "./PageHeader";

export default function BrokerAccounts() {
  const { isAuthenticated, user, refresh } = useAuth();
  const [brokers, setBrokers] = useState<BrokerCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const linked = Boolean(user?.broker_linked || user?.broker);

  const reloadCatalog = () => {
    getBrokerCatalog()
      .then(setBrokers)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    reloadCatalog();
  }, []);

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        step="broker"
        kicker="Execution"
        title="Connect only when real copy trading requires it."
        subtitle="Browse and paper-copy without credentials. Live mirroring needs a connected Delta or Kite account."
        actions={
          isAuthenticated ? (
            <Link className="rounded-xl bg-[#145cff] px-4 py-2.5 text-sm font-medium text-white" to="/dashboard">
              Open copy desk
            </Link>
          ) : null
        }
      />

      {isAuthenticated ? (
        <div className={`rounded-2xl border px-4 py-3 text-sm ${linked ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          {linked ? (
            <>
              Delta is connected for <span className="font-semibold">{user?.user_name}</span>
              {user?.broker ? ` via ${user.broker}` : ""}.{" "}
              <Link className="font-medium text-[#145cff]" to="/account">
                View trades and P&L
              </Link>
            </>
          ) : (
            <>
              Signed in as <span className="font-semibold">{user?.user_name}</span>. Your PaisaKo account is active; Delta still needs to be linked below.
            </>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          No live broker yet. You can still follow hosts and run paper copy.
        </div>
      )}

      {isAuthenticated && !linked ? (
        <DeltaConnectPanel
          onLinked={async () => {
            await refresh({ silent: true });
            setLoading(true);
            reloadCatalog();
          }}
        />
      ) : null}

      <section className="grid gap-4 lg:grid-cols-2">
        {loading
          ? [0, 1, 2, 3].map((item) => <div className="h-48 animate-pulse rounded-3xl border border-slate-200 bg-white" key={item} />)
          : brokers.map((broker) => <BrokerCard authenticated={isAuthenticated} broker={broker} key={broker.code} />)}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-semibold text-slate-950">Credential safety rules</h2>
        <div className="mt-4 grid gap-3 text-sm text-slate-600 md:grid-cols-2">
          <p>Broker API secrets must be encrypted at rest and never returned to the frontend after submission.</p>
          <p>Hosts never receive follower API credentials and never place orders directly into follower accounts.</p>
          <p>Every automatic order must pass backend authorization, risk validation, sizing, slippage checks, and audit logging.</p>
          <p>Read-only access is enough for discovery. Trade permissions are requested only for live copy.</p>
        </div>
      </section>
    </div>
  );
}

function BrokerCard({ broker, authenticated }: { broker: BrokerCatalogItem; authenticated: boolean }) {
  const navigate = useNavigate();
  const connected = broker.status === "CONNECTED";
  const available = connected || broker.status === "AVAILABLE" || broker.status === "EXISTING_LEGACY";

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold text-slate-950">{broker.displayName}</h2>
            {broker.firstIntegration ? (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                First integration
              </span>
            ) : null}
          </div>
          <p className="mt-2 text-sm text-slate-500">{broker.code.replace("_", " ")}</p>
        </div>
        <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${connected ? "border-emerald-200 bg-emerald-50 text-emerald-700" : available ? "border-slate-200 bg-slate-50 text-slate-700" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
          {connected ? "connected" : broker.status.toLowerCase().replace(/_/g, " ")}
        </span>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        {broker.capabilities.length ? (
          broker.capabilities.map((capability) => (
            <span className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600" key={capability}>
              {capability}
            </span>
          ))
        ) : (
          <span className="text-sm text-slate-500">Adapter planned. Business logic stays broker-agnostic.</span>
        )}
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        <button
          className="rounded-xl bg-[#145cff] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
          disabled={!available}
          onClick={() => navigate(connected ? "/account" : authenticated ? "/broker-accounts" : `/dashboard?next=${encodeURIComponent("/broker-accounts")}`)}
          type="button"
        >
          {connected ? "View account" : authenticated ? "Connect" : "Sign in to link"}
        </button>
      </div>
    </article>
  );
}

function DeltaConnectPanel({ onLinked }: { onLinked: () => Promise<void> }) {
  const [deltaAvailable, setDeltaAvailable] = useState(true);
  const [deltaMessage, setDeltaMessage] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.india.delta.exchange");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAuthConfig().then((result) => {
      if (!result.ok) return;
      setDeltaAvailable(result.deltaAvailable);
      setDeltaMessage("Enter your own Delta API key and secret.");
    });
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await loginWithDelta({
        api_key: apiKey.trim(),
        api_secret: apiSecret.trim(),
        base_url: baseUrl.trim(),
      });
      await onLinked();
    } catch (err: unknown) {
      const ax = err as { response?: { data?: { detail?: string } }; message?: string };
      setError(ax.response?.data?.detail || ax.message || "Delta login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-semibold text-slate-950">Connect Delta Exchange</h2>
      <p className="mt-1 text-sm text-slate-500">This keeps the broker session with your PaisaKo login so Account can load wallets, trades, and P&L.</p>
      {deltaMessage ? <p className="mt-2 text-xs text-slate-500">{deltaMessage}</p> : null}
      <form className="mt-4 space-y-3" onSubmit={submit}>
        {(
          <>
            <label className="block text-sm font-medium">
              API key
              <input className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#145cff]" onChange={(e) => setApiKey(e.target.value)} required value={apiKey} />
            </label>
            <label className="block text-sm font-medium">
              API secret
              <input className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#145cff]" onChange={(e) => setApiSecret(e.target.value)} required type="password" value={apiSecret} />
            </label>
            <label className="block text-sm font-medium">
              Environment
              <select className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#145cff]" onChange={(e) => setBaseUrl(e.target.value)} value={baseUrl}>
                <option value="https://api.india.delta.exchange">India production</option>
                <option value="https://cdn-ind.testnet.deltaex.org">India testnet</option>
              </select>
            </label>
          </>
        )}
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        <button className="rounded-xl bg-[#145cff] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50" disabled={loading || !deltaAvailable} type="submit">
          {loading ? "Connecting..." : "Connect Delta"}
        </button>
      </form>
    </section>
  );
}
