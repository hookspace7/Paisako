import { apiClient } from "./client";

export interface AuthStatus {
  authenticated: boolean;
  user?: {
    user_name: string;
    user_id: string;
    email?: string;
    broker?: string;
    role?: "host" | "subscriber";
    broker_linked?: boolean;
    trading_mode?: "AUTOMATED" | "MANUAL" | "COPY";
    onboarding_complete?: boolean;
    approval_status?: ApprovalStatus;
  };
}

export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface SignupResult {
  authenticated: false;
  approval_status: ApprovalStatus;
  user: { email: string; user_name: string; role: "host" | "subscriber" };
}

export interface AuthConfig {
  configured: boolean;
  message: string;
  delta_available?: boolean;
  delta_configured?: boolean;
  delta_message?: string;
}

export type AuthConfigResult =
  | { ok: true; configured: boolean; message: string; deltaAvailable: boolean; deltaConfigured: boolean; deltaMessage?: string }
  | { ok: false; reason: "network" | "server_error"; message?: string };

export const getAuthConfig = async (): Promise<AuthConfigResult> => {
  try {
    const res = await apiClient.get<AuthConfig>("/api/auth/config");
    return {
      ok: true,
      configured: res.data.configured,
      message: res.data.message,
      deltaAvailable: Boolean(res.data.delta_available),
      deltaConfigured: Boolean(res.data.delta_configured),
      deltaMessage: res.data.delta_message,
    };
  } catch (err: unknown) {
    const ax = err as { response?: { status: number; data?: { detail?: string } }; message?: string };
    if (ax.response) {
      const detail = typeof ax.response?.data?.detail === "string" ? ax.response.data.detail : ax.response?.data;
      const msg = typeof detail === "string" ? detail : JSON.stringify(detail ?? "Server error");
      return {
        ok: false,
        reason: "server_error",
        message: msg || `Backend error (${ax.response.status})`,
      };
    }
    return { ok: false, reason: "network", message: ax.message || "Cannot reach backend" };
  }
};

export const getAuthStatus = async (signal?: AbortSignal) => {
  const res = await apiClient.get<AuthStatus>("/api/auth/status", { signal });
  return res.data;
};

export const loginWithDelta = async (
  body: { api_key?: string; api_secret?: string; base_url?: string; role?: "host" | "subscriber" } = {},
) => {
  const res = await apiClient.post<AuthStatus>("/api/auth/delta-login", body);
  return res.data;
};

export const getLoginUrl = () => {
  const base =
    import.meta.env.VITE_API_URL ||
    (import.meta.env.DEV ? "" : window.location.origin);
  const origin = base || (typeof window !== "undefined" ? window.location.origin : "");
  return `${origin || "/"}/api/auth/kite-login`;
};

export const logout = async () => {
  await apiClient.post("/api/auth/logout");
};

export const signupAccount = async (body: {
  email: string;
  password: string;
  full_name: string;
  role: "host" | "subscriber";
  mobile_number?: string;
  country?: string;
  trading_experience?: "BEGINNER" | "INTERMEDIATE" | "EXPERIENCED";
}) => {
  const res = await apiClient.post<SignupResult>("/api/auth/signup", body);
  return res.data;
};

export const loginAccount = async (body: { email: string; password: string }) => {
  const res = await apiClient.post<AuthStatus & { redirect?: string }>("/api/auth/login", body);
  return res.data;
};

export const completeOnboarding = async () => {
  await apiClient.post("/api/account/onboarding/complete");
};
