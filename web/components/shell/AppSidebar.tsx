"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BriefcaseBusiness } from "lucide-react";
import { timeAgo } from "@/lib/format";
import {
  SIDEBAR_COOKIE_NAME,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { useAppState } from "../AppState";
import { useNow } from "../hooks";
import { InlineScript } from "./InlineScript";
import { NAV, navIdFor, type NavId, type NavItem } from "./nav";

const GROUPS: { label: string; items: NavId[] }[] = [
  { label: "Pipeline", items: ["dashboard", "review", "queued", "applied", "explore"] },
  { label: "Analyze", items: ["insights"] },
];

// Patches the desktop sidebar to "collapsed" before paint when the cookie says so (see SidebarProvider).
const COLLAPSE_SCRIPT = `(function(){try{if(/(?:^|; )${SIDEBAR_COOKIE_NAME}=false/.test(document.cookie)){var e=document.querySelector('[data-slot="sidebar"][data-state]');if(e){e.setAttribute("data-state","collapsed");e.setAttribute("data-collapsible","icon")}}}catch(_){}})()`;

export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-lg bg-linear-to-br from-indigo-500 to-violet-500 text-white shadow-sm shadow-indigo-500/30 ${className}`}
    >
      <BriefcaseBusiness className="size-4" aria-hidden />
    </span>
  );
}

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  const { stats } = useAppState();
  const { setOpenMobile, isMobile } = useSidebar();
  const n = stats && item.count ? item.count(stats) : 0;
  const highlight = item.id === "review" && n > 0;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={n ? `${item.label} (${n})` : item.label}
        className="h-9 rounded-lg px-2.5 text-[13.5px] font-medium text-slate-600 hover:bg-slate-900/[0.04] hover:text-slate-900 data-active:bg-white data-active:text-slate-900 data-active:shadow-[0_1px_2px_rgb(15_23_42/0.06)] data-active:ring-1 data-active:ring-slate-200/80 [&>svg]:text-slate-400 data-active:[&>svg]:text-indigo-600"
      >
        <Link href={item.href} aria-current={active ? "page" : undefined} onClick={() => isMobile && setOpenMobile(false)}>
          <item.Icon aria-hidden />
          <span>{item.label}</span>
          {highlight && (
            <span aria-hidden className="absolute top-1 right-1 hidden size-1.5 rounded-full bg-indigo-600 group-data-[collapsible=icon]:block" />
          )}
        </Link>
      </SidebarMenuButton>
      {n > 0 && (
        <SidebarMenuBadge
          className={
            highlight
              ? "top-2! rounded-full bg-indigo-600 px-1.5 text-[11px] font-semibold text-white peer-data-active/menu-button:text-white"
              : "top-2! text-[12px] text-slate-500"
          }
        >
          {n}
        </SidebarMenuBadge>
      )}
    </SidebarMenuItem>
  );
}

function NavGroups({ active }: { active: NavId | null }) {
  return (
    <>
      {GROUPS.map((g) => (
        <SidebarGroup key={g.label} className="px-3 py-1.5">
          <SidebarGroupLabel className="px-2.5 text-[11px] font-medium tracking-wide text-slate-400 uppercase">{g.label}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {g.items.map((id) => (
                <NavLink key={id} item={NAV[id]} active={active === id} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </>
  );
}

/** usePathname suspends while prerendering routes with runtime params (/jobs/[id]); fallback = nothing highlighted. */
function NavGroupsWithPath() {
  return <NavGroups active={navIdFor(usePathname())} />;
}

function SettingsLinkWithPath() {
  return <NavLink item={NAV.settings} active={navIdFor(usePathname()) === "settings"} />;
}

function LastRun() {
  const { stats } = useAppState();
  const now = useNow(60_000);
  if (!stats || !now) return null;
  const alerts = stats.sources.filter((s) => s.alert || s.error).length;
  return (
    <div className="mx-1 rounded-xl border border-slate-200/70 bg-white/60 px-3 py-2.5 text-xs group-data-[collapsible=icon]:hidden">
      <p className="flex items-center gap-2 font-medium text-slate-700">
        <span className={`size-1.5 rounded-full ${alerts ? "bg-rose-500" : "bg-emerald-500"}`} aria-hidden />
        {stats.lastRunAt ? `Last run ${timeAgo(stats.lastRunAt, now)}` : "No run yet"}
      </p>
      <p className="mt-0.5 pl-3.5 text-slate-500">
        {alerts ? `${alerts} source${alerts === 1 ? " needs" : "s need"} attention` : "All sources healthy"}
      </p>
    </div>
  );
}

export function AppSidebar() {
  return (
    <>
      <Sidebar collapsible="icon" className="border-sidebar-border! backdrop-blur-xl">
        <SidebarHeader className="px-3 pt-4 pb-2">
          <Link
            href="/"
            className="flex h-10 items-center gap-2.5 rounded-lg px-1 outline-hidden focus-visible:ring-2 focus-visible:ring-ring group-data-[collapsible=icon]:px-0"
          >
            <LogoMark />
            <span className="min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
              <span className="block text-[15px] font-semibold tracking-tight text-slate-900">JobHunter</span>
              <span className="block truncate text-xs text-slate-500">Selim Boudagga</span>
            </span>
          </Link>
        </SidebarHeader>
        <SidebarContent className="pt-2">
          <Suspense fallback={<NavGroups active={null} />}>
            <NavGroupsWithPath />
          </Suspense>
        </SidebarContent>
        <SidebarFooter className="gap-3 px-3 pb-4">
          <LastRun />
          <SidebarMenu>
            <Suspense fallback={<NavLink item={NAV.settings} active={false} />}>
              <SettingsLinkWithPath />
            </Suspense>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <InlineScript html={COLLAPSE_SCRIPT} />
    </>
  );
}
