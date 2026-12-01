"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BriefcaseBusiness, Clock, Compass, Inbox, Send, Settings } from "lucide-react";
import { useAppState } from "./AppState";
import { cx } from "./ui";

type TabId = "review" | "queued" | "applied" | "explore" | "settings";

const TABS: { id: TabId; href: string; label: string; Icon: typeof Inbox }[] = [
  { id: "review", href: "/", label: "To apply", Icon: Inbox },
  { id: "queued", href: "/queued", label: "Queued", Icon: Clock },
  { id: "applied", href: "/applied", label: "Applied", Icon: Send },
  { id: "explore", href: "/explore", label: "Explore", Icon: Compass },
  { id: "settings", href: "/settings", label: "Settings", Icon: Settings },
];

function tabFor(pathname: string): TabId | null {
  if (pathname === "/") return "review";
  const seg = pathname.split("/")[1];
  return (TABS.find((t) => t.id === seg)?.id as TabId | undefined) ?? null;
}

/** Reads the pathname; must sit inside <Suspense> (job pages have runtime params). */
export function NavWithPath() {
  const pathname = usePathname();
  return <Nav active={tabFor(pathname)} />;
}

export function Nav({ active }: { active: TabId | null }) {
  const { stats } = useAppState();
  const badge: Partial<Record<TabId, number>> = {
    review: stats?.counts.review,
    queued: stats?.counts.queued,
    applied: stats?.counts.replied, // replies waiting for Selim
  };

  return (
    <>
      {/* Desktop / tablet: left sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface px-3 py-5 md:flex">
        <Link href="/" className="mb-6 flex items-center gap-2.5 px-3 text-lg font-semibold">
          <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-fg">
            <BriefcaseBusiness size={18} aria-hidden />
          </span>
          JobHunter
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {TABS.map(({ id, href, label, Icon }) => {
            const on = active === id;
            const n = badge[id];
            return (
              <Link
                key={id}
                href={href}
                aria-current={on ? "page" : undefined}
                className={cx(
                  "flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition-colors",
                  on ? "bg-accent-soft text-accent-ink" : "text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <Icon size={20} aria-hidden />
                <span className="flex-1">{label}</span>
                {!!n && (
                  <span className={cx("rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums", id === "applied" ? "bg-good-soft text-good" : "bg-accent text-accent-fg")}>
                    {n}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Phone: bottom tab bar */}
      <nav
        aria-label="Main"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden"
      >
        <ul className="mx-auto grid h-(--tabbar-h) max-w-lg grid-cols-5">
          {TABS.map(({ id, href, label, Icon }) => {
            const on = active === id;
            const n = badge[id];
            return (
              <li key={id}>
                <Link
                  href={href}
                  aria-current={on ? "page" : undefined}
                  aria-label={n ? `${label}, ${n} waiting` : label}
                  className={cx(
                    "flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                    on ? "text-accent-ink" : "text-muted",
                  )}
                >
                  <span className="relative">
                    <Icon size={22} strokeWidth={on ? 2.4 : 2} aria-hidden />
                    {!!n && (
                      <span
                        className={cx(
                          "absolute -right-2.5 -top-1.5 min-w-[18px] rounded-full px-1 text-center text-[10px] font-bold leading-[18px] tabular-nums",
                          id === "applied" ? "bg-good text-white dark:text-gray-950" : "bg-accent text-accent-fg",
                        )}
                        aria-hidden
                      >
                        {n > 99 ? "99+" : n}
                      </span>
                    )}
                  </span>
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
