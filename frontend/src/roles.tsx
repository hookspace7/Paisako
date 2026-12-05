import type { ReactNode } from "react";
import { BarChart3 } from "lucide-react";

export type AppRole = "host" | "subscriber";

export type NavItem = {
  to: string;
  label: string;
  icon: ReactNode;
};

export function homeForRole(role?: string | null) {
  return role === "host" || role === "subscriber" ? "/dashboard" : "/discover";
}

export function isHostRole(role?: string | null) {
  return role === "host";
}

const ICONS = {
  discover: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
    </svg>
  ),
  hosts: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17 20h5v-2a4 4 0 00-4-4h-1M9 20H4v-2a4 4 0 014-4h1m8-4a4 4 0 11-8 0 4 4 0 018 0z" />
    </svg>
  ),
  paper: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12h6m-6 4h6M7 4h10a2 2 0 012 2v14l-7-3-7 3V6a2 2 0 012-2z" />
    </svg>
  ),
  desk: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  ),
  brokers: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M8 14v3m4-3v3m4-3v3M3 21h18M3 10h18M3 7l9-4 9 4M4 10h16v11H4V10z" />
    </svg>
  ),
  orders: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
    </svg>
  ),
  trade: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
    </svg>
  ),
  research: (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
    </svg>
  ),
};

const performanceNav: NavItem = { to: "/performance", label: "Performance", icon: <BarChart3 className="h-5 w-5" strokeWidth={1.8} /> };

export const SUBSCRIBER_NAV: NavItem[] = [
  { to: "/dashboard", label: "Subscriber desk", icon: ICONS.desk },
  performanceNav,
  { to: "/trades", label: "My trades", icon: ICONS.orders },
  { to: "/discover", label: "Discover traders", icon: ICONS.discover },
  { to: "/my-hosts", label: "My traders", icon: ICONS.hosts },
  { to: "/paper-copy", label: "Paper copy", icon: ICONS.paper },
  { to: "/markets", label: "Markets", icon: ICONS.trade },
  { to: "/account", label: "Account", icon: ICONS.orders },
];

export const HOST_NAV: NavItem[] = [
  { to: "/dashboard", label: "Host desk", icon: ICONS.desk },
  { to: "/performance", label: "Performance", icon: <BarChart3 className="h-5 w-5" strokeWidth={1.8} /> },
  { to: "/markets", label: "Markets", icon: ICONS.trade },
  { to: "/account", label: "Account", icon: ICONS.orders },
];

export const GUEST_NAV: NavItem[] = SUBSCRIBER_NAV.filter((item) => item.to !== "/dashboard" && !["/account", "/performance", "/trades"].includes(item.to));

export function navForRole(role?: string | null, authenticated = false, mode = "AUTOMATED") {
  if (!authenticated) return GUEST_NAV;
  if (isHostRole(role)) return HOST_NAV;
  if (mode !== "COPY") return [
    { to: "/dashboard", label: mode === "MANUAL" ? "Manual trading" : "Automated trading", icon: ICONS.desk },
    ...SUBSCRIBER_NAV.filter(item => ["/performance", "/trades", "/discover", "/markets"].includes(item.to)),
    { to: "/account", label: "Account & Settings", icon: ICONS.orders },
  ];
  return SUBSCRIBER_NAV;
}
