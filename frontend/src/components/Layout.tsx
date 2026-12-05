import { Outlet, Link, useLocation } from "react-router-dom";
import { logout } from "../api/auth";
import IndexTicker from "./IndexTicker";
import { useAuth } from "../hooks/useAuth";
import { homeForRole, isHostRole, navForRole } from "../roles";
import { ArrowRight, Crown, Settings } from "lucide-react";
import { FollowerNotificationBell } from "../hooks/useFollowerDesk";

function isNavActive(pathname: string, to: string) {
  if (to === "/discover") return pathname === "/discover" || pathname.startsWith("/trader/");
  return pathname === to || pathname.startsWith(`${to}/`);
}

export default function Layout() {
  const location = useLocation();
  const { user, isAuthenticated } = useAuth();
  const role = user?.role;
  const navItems = navForRole(role, isAuthenticated, user?.trading_mode);
  const host = isHostRole(role);
  const terminal = host && location.pathname === "/markets";

  const handleLogout = async () => {
    await logout();
    window.location.href = "/";
  };

  return (
    <div className="min-h-screen bg-[#F5F8F5] text-slate-800">
      <div className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/95 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
          <Link to={isAuthenticated ? homeForRole(role) : "/discover"} className="flex shrink-0 items-center gap-2 md:w-[192px]">
            <img className="paisako-app-wordmark" src="/brand/paisako-wordmark.webp" alt="PaisaKo" width="760" height="201" />
          </Link>

          {isAuthenticated ? (
            <div className="min-w-0 flex-1 overflow-hidden rounded-xl bg-slate-950 px-3 py-1.5">
              <IndexTicker />
            </div>
          ) : (
            <p className="hidden min-w-0 flex-1 text-sm font-medium text-slate-500 md:block">
              Browse hosts first. Sign in as a subscriber or host when you are ready.
            </p>
          )}

          <div className="flex shrink-0 items-center gap-2">
            {isAuthenticated && !host && user?.trading_mode === "COPY" && <FollowerNotificationBell />}
            {isAuthenticated ? (
              <>
                <span className="hidden rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium capitalize text-slate-600 md:inline">
                  {role || "subscriber"}
                </span>
                <span className={`hidden rounded-full px-2.5 py-1 text-[11px] font-medium md:inline ${user?.broker_linked || user?.broker ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                  {user?.broker_linked || user?.broker ? `${user?.broker || "broker"} connected` : "broker not linked"}
                </span>
                <span className="hidden max-w-[140px] truncate text-xs font-medium text-slate-500 md:inline">
                  {user?.user_name}
                </span>
                <button
                  onClick={handleLogout}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:border-slate-300 hover:text-[#102033]"
                  type="button"
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link
                to="/dashboard"
                className="rounded-xl bg-[#00734b] px-4 py-2 text-xs font-medium text-white hover:bg-[#0b4732]"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="flex">
        <aside className={`sticky top-[53px] z-30 hidden h-[calc(100vh-53px)] w-[220px] shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-4 ${terminal ? "" : "md:flex"}`}>
          <p className="px-3 text-[10px] font-medium uppercase tracking-[0.16em] text-slate-400">
            {isAuthenticated && !host && user?.trading_mode !== "COPY" ? `${user?.trading_mode === "MANUAL" ? "Manual" : "Automated"} trading` : host ? "Host desk" : isAuthenticated ? "Subscriber desk" : "Journey"}
          </p>
          <nav className="mt-2 space-y-1">
            {navItems.map((item) => {
              const active = isNavActive(location.pathname, item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    active ? "bg-[#00734b]/10 text-[#00734b]" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                  }`}
                >
                  {item.icon}
                  {item.label}
                </Link>
              );
            })}
          </nav>
          {(!isAuthenticated || host || user?.trading_mode === "COPY") && <div className="mt-auto rounded-lg bg-[#eaf3e9] p-4">
            {host && <Crown size={25} className="mb-3 text-[#00734b]" />}
            <p className="text-base font-bold leading-tight text-[#102033]">{host ? "Grow your trading brand" : "Paper first"}</p>
            <p className="mt-2 text-xs leading-5 text-slate-500">{host ? "Share your track record and build a following around your trading." : "Follow, simulate, then connect execution."}</p>
            {host && <Link to="/dashboard#host-records" className="mt-3 flex items-center justify-between rounded-lg bg-[#00734b] p-2.5 text-xs font-semibold text-white">Your trading record<ArrowRight size={15} /></Link>}
          </div>}
          {isAuthenticated && <Link to="/broker-accounts" className="mt-6 flex items-center gap-3 px-3 py-2 text-sm text-slate-500"><Settings size={18} />Broker settings</Link>}
        </aside>

        <div className="min-w-0 flex-1">
          <nav className={`flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-2 py-2 ${terminal ? "" : "md:hidden"}`}>
            {navItems.map((item) => {
              const active = isNavActive(location.pathname, item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium ${
                    active ? "bg-[#00734b] text-white" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <main className={terminal ? "paisako-terminal-main p-2 sm:p-3" : "p-4 md:p-6"}>
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
