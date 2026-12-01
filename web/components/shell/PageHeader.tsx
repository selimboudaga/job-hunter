"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RotateCw, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppState } from "../AppState";

/** Amber pill shown in every header while dry run is ON (nothing is emailed). */
function DryRunPill() {
  const { stats } = useAppState();
  if (!stats?.dryRun) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href="/settings"
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50/90 px-2.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100"
        >
          <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
          Dry run
        </Link>
      </TooltipTrigger>
      <TooltipContent>Nothing is emailed. Change it in Settings.</TooltipContent>
    </Tooltip>
  );
}

/** Desktop: a search field that opens Explore with the query. Phones: an icon link to Explore. */
function HeaderSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <>
      <form
        role="search"
        className="relative hidden lg:block"
        onSubmit={(e) => {
          e.preventDefault();
          router.push(q.trim() ? `/explore?q=${encodeURIComponent(q.trim())}` : "/explore");
        }}
      >
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search jobs…"
          aria-label="Search jobs by title or company"
          className="h-8 w-56 rounded-lg border border-slate-200/80 bg-white/70 pr-3 pl-8 text-sm text-slate-900 shadow-xs transition-[width,box-shadow] outline-none placeholder:text-slate-400 focus:w-72 focus:border-indigo-300 focus:ring-3 focus:ring-indigo-500/15"
        />
      </form>
      <Button asChild variant="ghost" size="icon" className="text-slate-500 lg:hidden">
        <Link href="/explore" aria-label="Search jobs">
          <Search />
        </Link>
      </Button>
    </>
  );
}

export function RefreshButton({ onClick, spinning }: { onClick: () => void; spinning?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className="text-slate-500" onClick={onClick} aria-label="Refresh" disabled={spinning}>
          <RotateCw className={cn(spinning && "animate-spin")} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Refresh</TooltipContent>
    </Tooltip>
  );
}

/** Slim sticky header: sidebar toggle, title + subtitle on the left; dry-run pill, search and actions on the right. */
export function PageHeader({
  title,
  subtitle,
  actions,
  leading,
  search = true,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  leading?: React.ReactNode;
  search?: boolean;
}) {
  return (
    <header className="pt-safe sticky top-0 z-30 border-b border-slate-200/60 bg-[#f7f8fb]/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 w-full max-w-screen-2xl items-center gap-2 px-4 sm:gap-3 sm:px-6 lg:px-8">
        <div className={cn("flex items-center gap-2 sm:gap-3", leading && "hidden md:flex")}>
          <Tooltip>
            <TooltipTrigger asChild>
              <SidebarTrigger className="-ml-1.5 size-8 text-slate-500 hover:text-slate-900" />
            </TooltipTrigger>
            <TooltipContent className="hidden md:block">
              Toggle sidebar <kbd className="ml-1 rounded bg-white/15 px-1 font-sans text-[11px]">Ctrl B</kbd>
            </TooltipContent>
          </Tooltip>
          <Separator orientation="vertical" className="mr-1 h-5! bg-slate-200" />
        </div>
        {leading}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold tracking-tight text-slate-900 sm:text-[17px]">{title}</h1>
          {subtitle && <div className="truncate text-xs text-slate-500 sm:text-[13px]">{subtitle}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <DryRunPill />
          {search && <HeaderSearch />}
          {actions}
        </div>
      </div>
    </header>
  );
}

/** Wide fluid page body (up to max-w-screen-2xl), with room for the phone tab bar. */
export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("page-bottom mx-auto w-full max-w-screen-2xl px-4 pt-5 sm:px-6 sm:pt-6 lg:px-8", className)}>{children}</div>;
}

