import { Navigate, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useRef } from "react";
import { useAuth } from "../hooks/useAuth";
import { isPublicAppPath } from "../journey";
import Layout from "./Layout";
import { BrandMark } from "./BrandLogo";
import Login from "./Login";
import BrokerOnboarding from "./BrokerOnboarding";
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
      <div className="flex min-h-[100dvh] items-center justify-center p-6 font-ui text-ink">
        <div className="rounded-card border border-white bg-card px-10 py-8 text-center shadow-card ring-1 ring-line/50">
          <BrandMark size={44} className="mx-auto mb-4 animate-pulse" />
          <p className="font-semibold">Opening PaisaKo</p>
          <p className="mt-1.5 text-sm text-ink-muted">Checking your session and loading your desk.</p>
        </div>
      </div>
    );
  }

  if (isAuthenticated && user?.onboarding_complete === false && !user.broker_linked) {
    return <BrokerOnboarding />;
  }

  const copyPath = ["/my-hosts", "/paper-copy"].includes(location.pathname);
  if (isAuthenticated && user?.role === "subscriber" && user?.trading_mode !== "COPY" && copyPath) return <Navigate to="/account" replace />;
  return <FollowerDeskProvider><Layout /></FollowerDeskProvider>;
}
