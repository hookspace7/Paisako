export const PAPER_COPY_KEY = "tradehook_paper_copy";

export type JourneyStepId = "discover" | "follow" | "paper" | "broker" | "copy";

export type PaperCopySession = {
  host: string;
  displayName: string;
  capital: number;
  risk: number;
  leverage: number;
  durationDays: number;
  startedAt: string;
};

export const JOURNEY_STEPS: { id: JourneyStepId; label: string; to: string }[] = [
  { id: "discover", label: "Discover", to: "/discover" },
  { id: "follow", label: "Follow", to: "/my-hosts" },
  { id: "paper", label: "Paper copy", to: "/paper-copy" },
  { id: "broker", label: "Broker", to: "/broker-accounts" },
  { id: "copy", label: "Activity", to: "/dashboard" },
];

export function isPublicAppPath(pathname: string) {
  return (
    pathname === "/discover" ||
    pathname.startsWith("/trader/") ||
    pathname === "/my-hosts" ||
    pathname === "/paper-copy" ||
    pathname === "/broker-accounts" ||
    pathname === "/markets" ||
    pathname.startsWith("/chart/")
  );
}

export function getPaperCopySession(): PaperCopySession | null {
  try {
    const raw = localStorage.getItem(PAPER_COPY_KEY);
    return raw ? (JSON.parse(raw) as PaperCopySession) : null;
  } catch {
    return null;
  }
}

export function savePaperCopySession(session: PaperCopySession) {
  localStorage.setItem(PAPER_COPY_KEY, JSON.stringify(session));
}

export function clearPaperCopySession() {
  localStorage.removeItem(PAPER_COPY_KEY);
}

import { homeForRole } from "./roles";

export function safeNextPath(value: string | null, role?: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return homeForRole(role);
  if ((value === "/discover" || value.startsWith("/trader/") || value === "/my-hosts" || value === "/paper-copy") && role === "host") {
    return "/dashboard";
  }
  return value;
}
