"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSidebar } from "@/components/ui/sidebar";
import { useAppState } from "../AppState";
import { NAV, navIdFor, type NavId } from "./nav";

const TABS: NavId[] = ["dashboard", "review", "applied", "explore"];
const SHORT: Partial<Record<NavId, string>> = { dashboard: "Home" };

const itemClass = "flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors";

function TabBar({ pathname }: { pathname: string }) {
  const { stats } = useAppState();
  const { setOpenMobile, openMobile } = useSidebar();
  // The job page has its own sticky action bar (and a back button) instead.
  if (pathname.startsWith("/jobs/")) return null;
  const active = navIdFor(pathname);
  const moreActive = active !== null && !TABS.includes(active);

  return (
    <nav
      aria-label="Main"
      className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/70 bg-white/80 backdrop-blur-xl md:hidden"
    >
      <ul className="mx-auto grid h-(--tabbar-h) max-w-md grid-cols-5">
        {TABS.map((id) => {
          const item = NAV[id];
          const on = active === id;
          const n = stats && item.count ? item.count(stats) : 0;
          return (
            <li key={id}>
              <Link
                href={item.href}
                aria-current={on ? "page" : undefined}
                aria-label={n ? `${item.label}, ${n} waiting` : item.label}
                className={cn(itemClass, on ? "text-indigo-600" : "text-slate-500 active:text-slate-900")}
              >
                <span className="relative">
                  <item.Icon className="size-[22px]" strokeWidth={on ? 2.2 : 1.8} aria-hidden />
                  {n > 0 && (
                    <span
                      aria-hidden
                      className="absolute -top-1.5 -right-2.5 min-w-[18px] rounded-full bg-indigo-600 px-1 text-center text-[10px] leading-[18px] font-semibold text-white tabular-nums ring-2 ring-white"
                    >
                      {n > 99 ? "99+" : n}
                    </span>
                  )}
                </span>
                {SHORT[id] ?? item.label}
              </Link>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            onClick={() => setOpenMobile(true)}
            aria-expanded={openMobile}
            className={cn(itemClass, "w-full", moreActive ? "text-indigo-600" : "text-slate-500 active:text-slate-900")}
          >
            <Menu className="size-[22px]" strokeWidth={moreActive ? 2.2 : 1.8} aria-hidden />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}

function TabBarWithPath() {
  return <TabBar pathname={usePathname()} />;
}

/** Phones only. Reads the pathname inside Suspense (it suspends while prerendering /jobs/[id]). */
export function MobileTabBar() {
  return (
    <Suspense fallback={null}>
      <TabBarWithPath />
    </Suspense>
  );
}
