import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { getAuthConfig, loginAccount, loginWithDelta, signupAccount } from "../api/auth";
import { useAuth } from "../hooks/useAuth";
import { safeNextPath } from "../journey";
import { type AppRole } from "../roles";

type ConfigState = "loading" | "ok" | "not_configured" | "connection_error" | "backend_error";
type Mode = "signup" | "login";
type Step = "account" | "broker";

export default function Login({ error }: { error?: string }) {
  const { refresh, isAuthenticated, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedRole = searchParams.get("role") === "host" ? "host" : searchParams.get("role") === "subscriber" ? "subscriber" : null;
  const [mode, setMode] = useState<Mode>(searchParams.get("mode") === "login" ? "login" : "signup");
  const [step, setStep] = useState<Step>(isAuthenticated ? "broker" : "account");
  const [role, setRole] = useState<AppRole | null>(requestedRole);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(error || null);
  const [submitting, setSubmitting] = useState(false);
  const [configState, setConfigState] = useState<ConfigState>("loading");
  const [configMessage, setConfigMessage] = useState("");
  const [deltaAvailable, setDeltaAvailable] = useState(true);
  const [deltaMessage, setDeltaMessage] = useState("");
  const [brokerTab, setBrokerTab] = useState<"kite" | "delta">("delta");
  const [deltaApiKey, setDeltaApiKey] = useState("");
  const [deltaApiSecret, setDeltaApiSecret] = useState("");
  const [deltaBaseUrl, setDeltaBaseUrl] = useState("https://api.india.delta.exchange");
  const [deltaLoading, setDeltaLoading] = useState(false);

  const activeRole = (user?.role as AppRole | undefined) || role || "subscriber";

  const finish = async (selectedRole: AppRole) => {
    await refresh({ silent: true, requireAuthenticated: true });
    const requested = searchParams.get("next") || location.pathname;
    navigate(safeNextPath(requested, selectedRole), { replace: true });
  };

  useEffect(() => {
    if (isAuthenticated) setStep("broker");
  }, [isAuthenticated]);

  useEffect(() => {
    getAuthConfig()
      .then((r) => {
        if (r.ok) {
          setConfigMessage(r.message);
          setDeltaAvailable(r.deltaAvailable);
          setDeltaMessage("Enter your own Delta API key and secret.");
          setConfigState(r.configured || r.deltaAvailable ? "ok" : "not_configured");
        } else {
          setConfigMessage(r.message ?? "Unknown error");
          setConfigState(r.reason === "network" ? "connection_error" : "backend_error");
        }
      })
      .catch(() => {
        setConfigState("connection_error");
        setConfigMessage("Cannot reach backend");
      });
  }, []);

  const handleAccount = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (mode === "signup" && !role) {
      setFormError("Choose host or subscriber.");
      return;
    }
    setSubmitting(true);
    try {
      const result =
        mode === "signup"
          ? await signupAccount({ email, password, full_name: fullName, role: role || "subscriber" })
          : await loginAccount({ email, password });
      const nextRole = (result.user?.role || role || "subscriber") as AppRole;
      setRole(nextRole);
      // The account exists now, even if the browser rejects the session cookie.
      setMode("login");
      await finish(nextRole);
    } catch (err: unknown) {
      const ax = err as { response?: { data?: { detail?: string } }; message?: string };
      setFormError(typeof ax.response?.data?.detail === "string" ? ax.response.data.detail : ax.message || "Could not continue.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleKite = () => {
    const backend = import.meta.env.VITE_BACKEND_URL || "http://localhost:8000";
    window.location.href = `${backend.replace(/\/$/, "")}/api/auth/kite-login?role=${activeRole}`;
  };

  const handleDeltaLogin = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setDeltaLoading(true);
    try {
      await loginWithDelta({
        api_key: deltaApiKey.trim(),
        api_secret: deltaApiSecret.trim(),
        base_url: deltaBaseUrl.trim(),
        role: activeRole,
      });
      await finish(activeRole);
    } catch (err: unknown) {
      const ax = err as { response?: { data?: { detail?: string } }; message?: string };
      setFormError(ax.response?.data?.detail || ax.message || "Delta login failed");
    } finally {
      setDeltaLoading(false);
    }
  };

  const canConnect = configState === "ok";

  return (
    <div className="min-h-screen bg-[#F5F8F5] text-[#102033]">
      <header className="border-b border-slate-200 bg-white">
        <nav className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
          <Link className="flex items-center gap-2" to="/">
            <img className="paisako-app-wordmark" src="/brand/paisako-wordmark.webp" alt="PaisaKo" width="760" height="201" />
          </Link>
          <Link className="text-sm font-medium text-slate-600 hover:text-[#00734b]" to="/discover">
            Browse as guest
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-12">
        {step === "account" ? (
          <div className="grid gap-8 lg:grid-cols-[1fr_1.05fr] lg:items-start">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-[#00734b]">Create an account</p>
              <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] md:text-4xl">Sign up as a host or subscriber.</h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-slate-600">
                Subscribers find hosts, paper-copy trades, then link a broker. Hosts publish fills and see followers, live prices, and profit.
              </p>
            </div>
            <div className="rounded-[2rem] border border-slate-200 bg-white p-6 shadow-[0_20px_50px_rgba(16,32,51,0.08)]">
              <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                <button className={`rounded-lg px-3 py-2 text-sm font-medium ${mode === "signup" ? "bg-white shadow-sm" : "text-slate-500"}`} onClick={() => setMode("signup")} type="button">
                  Sign up
                </button>
                <button className={`rounded-lg px-3 py-2 text-sm font-medium ${mode === "login" ? "bg-white shadow-sm" : "text-slate-500"}`} onClick={() => setMode("login")} type="button">
                  Log in
                </button>
              </div>

              {mode === "signup" ? (
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <button
                    className={`rounded-2xl border p-4 text-left ${role === "subscriber" ? "border-[#00734b] bg-[#e7f3ea]" : "border-slate-200"}`}
                    onClick={() => setRole("subscriber")}
                    type="button"
                  >
                    <p className="text-xs font-medium uppercase tracking-[0.12em] text-[#00734b]">Subscriber</p>
                    <p className="mt-1 text-sm font-semibold">Follow hosts and paper copy</p>
                  </button>
                  <button
                    className={`rounded-2xl border p-4 text-left ${role === "host" ? "border-[#00734b] bg-[#e7f3ea]" : "border-slate-200"}`}
                    onClick={() => setRole("host")}
                    type="button"
                  >
                    <p className="text-xs font-medium uppercase tracking-[0.12em] text-slate-500">Host</p>
                    <p className="mt-1 text-sm font-semibold">Publish trades to followers</p>
                  </button>
                </div>
              ) : null}

              <form className="mt-5 space-y-3" onSubmit={handleAccount}>
                {mode === "signup" ? (
                  <label className="block text-sm font-medium">
                    Full name
                    <input className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#00734b]" onChange={(e) => setFullName(e.target.value)} required value={fullName} />
                  </label>
                ) : null}
                <label className="block text-sm font-medium">
                  Email
                  <input autoComplete="email" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#00734b]" onChange={(e) => setEmail(e.target.value)} required type="email" value={email} />
                </label>
                <label className="block text-sm font-medium">
                  Password
                  <input autoComplete={mode === "signup" ? "new-password" : "current-password"} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#00734b]" minLength={8} onChange={(e) => setPassword(e.target.value)} required type="password" value={password} />
                </label>
                {formError ? <p className="text-sm text-red-600">{formError}</p> : null}
                <button className="w-full rounded-xl bg-[#00734b] px-4 py-3 font-medium text-white disabled:opacity-50" disabled={submitting} type="submit">
                  {submitting ? "Please wait..." : mode === "signup" ? "Create account" : "Log in"}
                </button>
              </form>
            </div>
          </div>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[1fr_1.05fr] lg:items-center">
            <div>
              <h1 className="text-3xl font-semibold tracking-[-0.03em]">
                {activeRole === "host" ? "Link the host broker when you are ready." : "Link your broker to copy live."}
              </h1>
              <p className="mt-4 max-w-md text-sm leading-6 text-slate-600">
                {activeRole === "host"
                  ? "Your host desk already shows followers. Connecting Delta or Kite adds live prices and P&L from open trades."
                  : "You can keep paper-copying without a broker. Connect only when you want live mirroring."}
              </p>
              <button className="mt-5 text-sm font-medium text-[#00734b]" onClick={() => void finish(activeRole)} type="button">
                Skip for now
              </button>
            </div>

            <div className="rounded-[2rem] border border-slate-200 bg-white p-6 shadow-[0_20px_50px_rgba(16,32,51,0.08)]">
              <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                <button className={`rounded-lg px-3 py-2 text-sm font-medium ${brokerTab === "delta" ? "bg-white shadow-sm" : "text-slate-500"}`} onClick={() => setBrokerTab("delta")} type="button">
                  Delta
                </button>
                <button className={`rounded-lg px-3 py-2 text-sm font-medium ${brokerTab === "kite" ? "bg-white shadow-sm" : "text-slate-500"}`} onClick={() => setBrokerTab("kite")} type="button">
                  Kite
                </button>
              </div>

              {brokerTab === "delta" ? (
                <form className="mt-6 space-y-4" onSubmit={handleDeltaLogin}>
                  <h2 className="text-xl font-semibold">Connect Delta Exchange</h2>
                  {deltaMessage ? <p className="text-xs text-slate-500">{deltaMessage}</p> : null}
                  {(
                    <>
                      <label className="block text-sm font-medium">
                        API key
                        <input className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#00734b]" onChange={(e) => setDeltaApiKey(e.target.value)} required value={deltaApiKey} />
                      </label>
                      <label className="block text-sm font-medium">
                        API secret
                        <input className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#00734b]" onChange={(e) => setDeltaApiSecret(e.target.value)} required type="password" value={deltaApiSecret} />
                      </label>
                      <label className="block text-sm font-medium">
                        Environment
                        <select className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 outline-none focus:border-[#00734b]" onChange={(e) => setDeltaBaseUrl(e.target.value)} value={deltaBaseUrl}>
                          <option value="https://api.india.delta.exchange">India production</option>
                          <option value="https://cdn-ind.testnet.deltaex.org">India testnet</option>
                        </select>
                      </label>
                    </>
                  )}
                  {formError ? <p className="text-sm text-red-600">{formError}</p> : null}
                  <button className="w-full rounded-xl bg-[#00734b] px-4 py-3 font-medium text-white disabled:opacity-50" disabled={deltaLoading || !deltaAvailable} type="submit">
                    {deltaLoading ? "Connecting..." : "Connect to Delta"}
                  </button>
                </form>
              ) : (
                <div className="mt-6 space-y-4">
                  <h2 className="text-xl font-semibold">Connect to Kite</h2>
                  {configState === "connection_error" ? <p className="text-sm text-amber-700">{configMessage}</p> : null}
                  {formError && error ? <p className="text-sm text-red-600">{error}</p> : null}
                  <button className="w-full rounded-xl bg-[#102033] px-4 py-3 font-medium text-white disabled:opacity-50" disabled={!canConnect} onClick={handleKite} type="button">
                    Connect to Kite
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
