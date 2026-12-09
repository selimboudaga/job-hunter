import { Building2, ChartColumn, Clock, Compass, Inbox, LayoutDashboard, Send, Settings, type LucideIcon } from "lucide-react";
import type { Stats } from "@/lib/types";

export type NavId = "dashboard" | "review" | "queued" | "applied" | "explore" | "spontaneous" | "insights" | "settings";

export interface NavItem {
  id: NavId;
  href: string;
  label: string;
  Icon: LucideIcon;
  count?: (s: Stats) => number;
}

export const NAV: Record<NavId, NavItem> = {
  dashboard: { id: "dashboard", href: "/", label: "Dashboard", Icon: LayoutDashboard },
  review: { id: "review", href: "/review", label: "To apply", Icon: Inbox, count: (s) => s.counts.review },
  queued: { id: "queued", href: "/queued", label: "Queued", Icon: Clock, count: (s) => s.counts.queued },
  applied: { id: "applied", href: "/applied", label: "Applied", Icon: Send, count: (s) => s.counts.appliedAll },
  explore: { id: "explore", href: "/explore", label: "Explore", Icon: Compass, count: (s) => s.counts.explore },
  spontaneous: { id: "spontaneous", href: "/spontaneous", label: "Companies", Icon: Building2, count: (s) => s.counts.approval },
  insights: { id: "insights", href: "/insights", label: "Insights", Icon: ChartColumn },
  settings: { id: "settings", href: "/settings", label: "Settings", Icon: Settings },
};

export function navIdFor(pathname: string): NavId | null {
  if (pathname === "/") return "dashboard";
  const seg = pathname.split("/")[1];
  return seg in NAV && seg !== "dashboard" ? (seg as NavId) : null;
}
