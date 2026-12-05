import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getAuthStatus, type AuthStatus } from "../api/auth";

const AUTH_TIMEOUT_MS = 10000;

type AuthContextValue = {
  isAuthenticated: boolean;
  user: AuthStatus["user"];
  loading: boolean;
  error: string | null;
  refresh: (options?: { silent?: boolean; requireAuthenticated?: boolean }) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (options?: { silent?: boolean; requireAuthenticated?: boolean }) => {
    if (!options?.silent) setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
    try {
      const next = await getAuthStatus(controller.signal);
      setStatus(next);
      if (options?.requireAuthenticated && !next.authenticated) {
        throw new Error("Your session could not be saved. Allow cookies for this site and try logging in again.");
      }
    } catch (err) {
      setStatus((prev) => prev ?? { authenticated: false });
      setError(err instanceof Error ? err.message : "Connection failed");
      if (options?.requireAuthenticated) throw err;
    } finally {
      clearTimeout(timeout);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isAuthenticated: status?.authenticated ?? false,
      user: status?.user,
      loading,
      error,
      refresh,
    }),
    [error, loading, refresh, status],
  );

  return createElement(AuthContext.Provider, { value }, children);
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}
