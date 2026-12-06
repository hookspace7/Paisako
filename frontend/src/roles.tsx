import { ChartCandlestick, Activity, House, Settings, Users, BarChart3, type LucideIcon } from "lucide-react";

export type AppRole = "host" | "subscriber";

export type NavTab = { to: string; label: string };

export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Extra path prefixes that keep this item highlighted. */
  match?: string[];
  /** Sub-pages shown as tabs under the page title. */
  tabs?: NavTab[];
};

export function homeForRole(role?: string | null) {
  return role === "host" || role === "subscriber" ? "/dashboard" : "/discover";
}

export function isHostRole(role?: string | null) {
  return role === "host";
}

const COPY_TABS: NavTab[] = [
  { to: "/discover", label: "Discover" },
  { to: "/my-hosts", label: "Following" },
  { to: "/paper-copy", label: "Paper copy" },
];

const ACTIVITY: NavItem = {
  to: "/trades",
  label: "Activity",
  icon: Activity,
  match: ["/performance"],
  tabs: [{ to: "/trades", label: "Trades" }, { to: "/performance", label: "Performance" }],
};

const MARKETS: NavItem = { to: "/markets", label: "Markets", icon: ChartCandlestick, match: ["/chart/"] };
const SETTINGS: NavItem = { to: "/account", label: "Settings", icon: Settings, match: ["/broker-accounts"] };

function traders(withCopy: boolean): NavItem {
  return {
    to: "/discover",
    label: "Traders",
    icon: Users,
    match: ["/trader/", ...(withCopy ? ["/my-hosts", "/paper-copy"] : [])],
    tabs: withCopy ? COPY_TABS : undefined,
  };
}

export const HOST_NAV: NavItem[] = [
  { to: "/dashboard", label: "Host desk", icon: House, match: ["/host/"] },
  { to: "/performance", label: "Performance", icon: BarChart3 },
  { to: "/markets", label: "Markets", icon: ChartCandlestick, match: ["/chart/"] },
  SETTINGS,
];

export const GUEST_NAV: NavItem[] = [traders(true), MARKETS];

export function navForRole(role?: string | null, authenticated = false, mode = "AUTOMATED"): NavItem[] {
  if (!authenticated) return GUEST_NAV;
  if (isHostRole(role)) return HOST_NAV;
  if (mode !== "COPY") {
    return [
      { to: "/dashboard", label: mode === "MANUAL" ? "Manual trading" : "Automated trading", icon: House },
      traders(false),
      ACTIVITY,
      MARKETS,
      SETTINGS,
    ];
  }
  return [{ to: "/dashboard", label: "Home", icon: House }, traders(true), ACTIVITY, MARKETS, SETTINGS];
}

/** Every route reachable from the navigation, including section tabs. */
export function navDestinations(items: NavItem[]) {
  return items.flatMap((item) => [item.to, ...(item.tabs ?? []).map((tab) => tab.to)]).filter((to, i, all) => all.indexOf(to) === i);
}

export function activeNavItem(items: NavItem[], pathname: string) {
  const hit = (prefix: string) => pathname === prefix || pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
  return items.find((item) => hit(item.to) || item.tabs?.some((tab) => hit(tab.to)) || item.match?.some(hit));
}
