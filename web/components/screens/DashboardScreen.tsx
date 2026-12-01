"use client";

import Link from "next/link";
import { ArrowRight, Inbox } from "lucide-react";
import { api } from "@/lib/api";
import { num, pct, timeAgo } from "@/lib/format";
import type { Insights } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppState, visibleJobs } from "../AppState";
import { EmptyState, ErrorState, ListSkeleton, Panel, PanelHeader } from "../common";
import { FunnelCard, Sparkline } from "../charts/Bars";
import { DailyChart } from "../charts/DailyChart";
import { useLoad, useNow } from "../hooks";
import { JobList } from "../jobs/JobList";
import { SourceHealthTable } from "../SourceHealth";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

function Kpi({
  label,
  value,
  sub,
  spark,
  href,
}: {
  label: string;
  value: string | null;
  sub?: React.ReactNode;
  spark?: number[];
  href: string;
}) {
  return (
    <Link href={href} className="surface group flex flex-col p-4 transition-shadow hover:shadow-[0_1px_2px_rgb(15_23_42/0.04),0_14px_34px_-18px_rgb(15_23_42/0.22)] sm:p-5">
      <span className="flex items-center justify-between text-[13px] font-medium text-slate-500">
        {label}
        <ArrowRight className="size-3.5 -translate-x-1 text-slate-300 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
      </span>
      <div className="mt-2 flex items-end justify-between gap-2">
        {value === null ? <Skeleton className="h-8 w-14 bg-slate-200/60" /> : <span className="text-[28px] leading-none font-semibold tracking-tight text-slate-900">{value}</span>}
        {spark && spark.length > 1 && <Sparkline values={spark} className="hidden sm:block" />}
      </div>
      <span className="mt-2 min-h-4 truncate text-xs text-slate-500">{sub}</span>
    </Link>
  );
}

function sumLast(daily: Insights["daily"] | undefined, key: "kits" | "applied", days: number) {
  return daily ? daily.slice(-days).reduce((a, d) => a + d[key], 0) : 0;
}

export function DashboardScreen() {
  const { stats, refreshStats, hidden } = useAppState();
  const now = useNow(60_000);
  const ins = useLoad(() => api.insights(), "insights");
  const picks = useLoad(() => api.jobs("review", { limit: 5 }), "picks");
  const top = visibleJobs(picks.data, hidden, picks.fetchedAt);
  const i = ins.data;
  const t = i?.totals;

  const alerts = stats?.sources.filter((s) => s.alert || s.error).length ?? 0;
  let status = "Loading…";
  if (stats) {
    const run = !stats.lastRunAt ? "No pipeline run yet" : now ? `Last run ${timeAgo(stats.lastRunAt, now)}` : "Last run";
    status = `${run} · ${alerts ? `${alerts} source alert${alerts === 1 ? "" : "s"}` : "all sources healthy"}`;
  }

  const refresh = () => {
    ins.reload();
    picks.reload();
    refreshStats();
  };

  return (
    <>
      <PageHeader title="Dashboard" subtitle={status} actions={<RefreshButton onClick={refresh} spinning={(ins.loading && !!ins.data) || (picks.loading && !!picks.data)} />} />
      <Page className="space-y-5 lg:space-y-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Kpi
            label="To apply"
            href="/review"
            value={stats ? num(stats.counts.review) : null}
            sub={stats ? (stats.counts.newToday ? `+${stats.counts.newToday} in the last 24 h` : "No new kits today") : undefined}
            spark={i?.daily.slice(-14).map((d) => d.kits)}
          />
          <Kpi
            label="Applied"
            href="/applied"
            value={t ? num(t.applied) : null}
            sub={i ? `${sumLast(i.daily, "applied", 7)} in the last 7 days` : undefined}
            spark={i?.daily.slice(-14).map((d) => d.applied)}
          />
          <Kpi label="Replies" href="/applied" value={t ? num(t.replied) : null} sub={t ? `${t.interviews} interview${t.interviews === 1 ? "" : "s"}, ${t.offers} offer${t.offers === 1 ? "" : "s"}` : undefined} />
          <Kpi label="Response rate" href="/insights" value={t ? (t.applied ? pct(t.responseRate) : "–") : null} sub={t ? `${num(t.replied)} of ${num(t.applied)} applications` : undefined} />
        </div>

        {ins.error && !i ? (
          <Panel>
            <ErrorState message={ins.error} onRetry={ins.reload} />
          </Panel>
        ) : (
          <div className="grid gap-5 lg:grid-cols-3 lg:gap-6">
            {i ? (
              <>
                <DailyChart daily={i.daily} className="lg:col-span-2" />
                <FunnelCard insights={i} compact />
              </>
            ) : (
              <>
                <Skeleton className="h-[22rem] rounded-2xl bg-white/60 lg:col-span-2" />
                <Skeleton className="h-[22rem] rounded-2xl bg-white/60" />
              </>
            )}
          </div>
        )}

        <div className="grid items-start gap-5 lg:grid-cols-3 lg:gap-6">
          <Panel className="overflow-hidden lg:col-span-2">
            <PanelHeader
              title="Top picks"
              description="Best apply kits waiting for you"
              action={
                <Button asChild variant="ghost" size="sm" className="text-indigo-600 hover:text-indigo-700">
                  <Link href="/review">
                    View all
                    <ArrowRight />
                  </Link>
                </Button>
              }
            />
            {picks.error && !picks.data ? (
              <ErrorState message={picks.error} onRetry={picks.reload} />
            ) : !top ? (
              <ListSkeleton rows={4} />
            ) : top.length === 0 ? (
              <EmptyState icon={<Inbox />} title="No kits waiting" text="New kits arrive after each run (06:00, 11:00, 15:00, 19:00)." />
            ) : (
              <div className="border-t border-slate-200/70 lg:border-t-0">
                <JobList jobs={top} variant="compact" now={now} />
              </div>
            )}
          </Panel>

          <Panel className="overflow-hidden">
            <PanelHeader
              title="Sources"
              description="Last pipeline run"
              action={
                <Button asChild variant="ghost" size="sm" className="text-slate-500">
                  <Link href="/settings">Details</Link>
                </Button>
              }
            />
            <SourceHealthTable sources={stats?.sources ?? null} />
          </Panel>
        </div>
      </Page>
    </>
  );
}
