import { Navigate, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useRef } from "react";
import { useAuth } from "../hooks/useAuth";
import { isPublicAppPath } from "../journey";
import Layout from "./Layout";
import Login from "./Login";
import { FollowerDeskProvider } from "../hooks/useFollowerDesk";

export default function AppShell() {
  const { isAuthenticated, loading, error, refresh, user } = useAuth();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const publicRoute = isPublicAppPath(location.pathname);

  const hasRefreshedForDashboard = useRef(false);
  useEffect(() => {
    if (location.pathname === "/dashboard" && !isAuthenticated && !loading && !hasRefreshedForDashboard.current) {
      hasRefreshedForDashboard.current = true;
      void refresh();
    }
  }, [location.pathname, isAuthenticated, loading, refresh]);

  useEffect(() => {
    if (!isAuthenticated) return;
    if (user?.role === "subscriber" && location.pathname.startsWith("/host/")) {
      navigate("/dashboard", { replace: true });
    }
    if (user?.role === "host" && location.pathname === "/trades") {
      navigate("/dashboard", { replace: true });
    }
  }, [isAuthenticated, user?.broker, user?.role, location.pathname, navigate]);

  const urlError = searchParams.get("error") === "auth_failed" ? "Authentication failed. Please try again." : undefined;

  if (!isAuthenticated && !publicRoute) {
    return <Login error={urlError || error || undefined} />;
  }

  if (loading && !publicRoute) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F8F5] p-6 text-[#102033]">
        <div className="rounded-3xl border border-slate-200 bg-white px-8 py-6 text-center shadow-sm">
          <img className="mx-auto mb-4 h-10 w-10" src="/brand/paisako-mark.png" alt="" width="128" height="128" />
          <p className="font-semibold">Opening PaisaKo</p>
          <p className="mt-2 text-sm text-slate-500">Checking your session and loading the desk.</p>
        </div>
      </div>
    );
  }

  const copyPath = ["/my-hosts", "/paper-copy"].includes(location.pathname);
  if (isAuthenticated && user?.role === "subscriber" && user?.trading_mode !== "COPY" && copyPath) return <Navigate to="/account" replace />;
  return <FollowerDeskProvider><Layout /></FollowerDeskProvider>;
}
