import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getBrokerOverview, type BrokerOverview } from "../api/account";
import { useAuth } from "../hooks/useAuth";
import PageHeader from "./PageHeader";

function money(value?: number, currency = "USD") {
  const num = Number(value || 0);
  const prefix = ["USD", "USDT", "USDC"].includes(currency.toUpperCase()) ? "$" : `${currency} `;
  return `${prefix}${num.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export default function BrokerOverviewPage() {
  const { user } = useAuth();
  const [data, setData] = useState<BrokerOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const next = await getBrokerOverview();
      setData(next);
      const liveErrors = [...new Set(Object.values(next.errors || {}))];
      setError(liveErrors[0] || null);
    } catch (err) {
      const ax = err as { response?: { data?: { detail?: string } }; message?: string };
      setError(ax.response?.data?.detail || ax.message || "Could not load broker details.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 30000);
    return () => window.clearInterval(id);
  }, []);

  const currency = data?.balances?.currency || "USD";
  const profile = data?.profile;
  const positions = data?.positions || [];
  const trades = data?.trades || [];
  const wallets = data?.balances?.wallets || [];
  const whitelistIp = error?.match(/((?:\d{1,3}\.){3}\d{1,3}|[0-9a-f:]{15,})/i)?.[0] || null;

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageHeader
        kicker="Account"
        title="Broker profile, trades, and P&L."
        subtitle="Live Delta wallets, positions, fills, and P&L. Keys stay encrypted on the server and are never sent back to the browser."
        actions={
          <button className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium" onClick={() => void load()} type="button">
            Refresh
          </button>
        }
      />

      {error ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
          <p className="font-medium">{error.toLowerCase().includes("whitelist") ? "Delta blocked the API key from this computer." : "Broker details could not fully load."}</p>
          <p className="mt-2 leading-6">{error}</p>
          {error.toLowerCase().includes("whitelist") ? (
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-amber-900">
              <li>Open Delta India → Settings → API</li>
              <li>Edit the same API key you connected here</li>
              <li>
                Add <span className="font-mono">{whitelistIp || "this computer's IP"}</span> to the IP whitelist, or disable IP restriction
              </li>
              <li>Save, wait about a minute, then refresh this page</li>
            </ol>
          ) : null}
        </section>
      ) : null}

      {loading && !data ? <div className="h-40 animate-pulse rounded-2xl bg-slate-100" /> : null}

      {!loading && !data ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          No account snapshot yet.{" "}
          <Link className="font-medium text-[#145cff]" to="/broker-accounts">
            Connect Delta
          </Link>{" "}
          and refresh.
        </section>
      ) : null}

      {data ? (
        <>
          <section className="grid gap-3 md:grid-cols-4">
            <Stat label="Account" value={profile?.user_name || user?.user_name || "Delta"} />
            <Stat label="Available" value={money(data.balances?.available, currency)} />
            <Stat label="Open P&L" value={money(data.pnl?.unrealized, currency)} tone={(data.pnl?.unrealized || 0) < 0 ? "warn" : "ok"} />
            <Stat label="Realized P&L" value={money(data.pnl?.realized, currency)} tone={(data.pnl?.realized || 0) < 0 ? "warn" : "ok"} />
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold">Profile</h2>
            <div className="mt-3 grid gap-2 text-sm text-slate-600 md:grid-cols-2">
              <p>Name: {profile?.user_name || user?.user_name || "—"}</p>
              <p>Email: {profile?.email || user?.email || "Not returned by Delta"}</p>
              <p>Broker: {data.broker || "delta"}{data.cached ? " (cached)" : " (live)"}</p>
              <p>Delta user ID: {profile?.user_id || "—"}</p>
              <p>VIP: {(profile as { kyc_status?: string } | undefined)?.kyc_status || "—"}</p>
              <p>Last sync: {data.last_synced_at ? new Date(data.last_synced_at).toLocaleString() : "just now"}</p>
            </div>
            {wallets.length ? (
              <div className="mt-4 grid gap-2 sm:grid-cols-3">
                {wallets.slice(0, 6).map((wallet, index) => (
                  <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm" key={`${wallet.asset_symbol || wallet.symbol || "asset"}-${index}`}>
                    <p className="font-medium">{wallet.asset_symbol || wallet.symbol || "Asset"}</p>
                    <p className="font-mono">{wallet.available_balance ?? wallet.balance ?? "0"}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-sm text-slate-500">No wallet balances returned yet.</p>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold">Open positions</h2>
            <Table
              columns={["Symbol", "Qty", "Entry", "Mark", "Open P&L"]}
              empty="No open positions."
              rows={positions.map((pos) => [
                String(pos.tradingsymbol || "—"),
                String(pos.quantity ?? "—"),
                money(pos.average_price, currency),
                money(pos.last_price, currency),
                money(pos.unrealized_pnl ?? pos.pnl, currency),
              ])}
            />
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold">Recent fills</h2>
            <Table
              columns={["Symbol", "Side", "Qty", "Price"]}
              empty="No fills yet."
              rows={trades.map((trade) => [
                String(trade.tradingsymbol || trade.product_symbol || "—"),
                String(trade.transaction_type || trade.side || "—"),
                String(trade.quantity || trade.size || "—"),
                money(Number(trade.average_price || trade.price || 0), currency),
              ])}
            />
          </section>
        </>
      ) : null}
    </div>
  );
}

function Stat({ label, value, tone = "ok" }: { label: string; value: string; tone?: "ok" | "warn" }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className={`font-mono text-2xl font-semibold ${tone === "warn" ? "text-amber-700" : "text-slate-950"}`}>{value}</p>
      <p className="mt-1 text-sm text-slate-500">{label}</p>
    </div>
  );
}

function Table({ columns, rows, empty }: { columns: string[]; rows: string[][]; empty: string }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="min-w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-[0.12em] text-slate-400">
          <tr>
            {columns.map((col) => (
              <th className="px-2 py-2" key={col}>
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((row, index) => (
              <tr className="border-t border-slate-100" key={`${row[0]}-${index}`}>
                {row.map((cell, cellIndex) => (
                  <td className="px-2 py-2 font-mono" key={`${cell}-${cellIndex}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td className="px-2 py-4 text-slate-500" colSpan={columns.length}>
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
