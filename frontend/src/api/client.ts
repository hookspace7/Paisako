import axios from "axios";

// In dev, force the Vite proxy so auth cookies are same-origin.
// In production, VITE_API_URL can point at the deployed API origin.
const API_BASE = import.meta.env.DEV ? "" : (import.meta.env.VITE_API_URL ?? "");

export const apiClient = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  timeout: 10000,
  headers: { "Content-Type": "application/json" },
});

// Older screens sometimes render Axios' `error.message` directly. Normalize
// it here so users see the API's safe explanation instead of "status code 500".
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const payload = error?.response?.data;
    const message = typeof payload?.error?.message === "string"
      ? payload.error.message
      : typeof payload?.detail === "string"
        ? payload.detail
        : undefined;
    if (message) error.message = message;
    return Promise.reject(error);
  },
);

export const getWsUrl = () => {
  const base = import.meta.env.DEV ? "" : (import.meta.env.VITE_API_URL ?? window.location.origin);
  const origin = base || (typeof window !== "undefined" ? window.location.origin : "");
  const proto = origin.startsWith("https") ? "wss:" : "ws:";
  const host = origin.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return `${proto}//${host}/ws/prices`;
};
