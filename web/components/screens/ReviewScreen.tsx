"use client";

import Link from "next/link";
import { FlaskConical, PartyPopper } from "lucide-react";
import { api } from "@/lib/api";
import { useAppState, visibleJobs } from "../AppState";
import { useLoad } from "../hooks";
import { JobCard } from "../JobCard";
import { Page, PageHeader } from "../PageHeader";
import { buttonClass, Chip, EmptyState, ErrorState, ListSkeleton, RefreshButton, Skeleton, cx } from "../ui";

function StatTile({ label, value, href, tone }: { label: string; value: number | undefined; href: string; tone?: "good" | "warn" | "accent" }) {
  return (
    <Link
      href={href}
      className="flex flex-col rounded-xl border border-line bg-surface px-3 py-2.5 shadow-card transition-colors hover:border-accent/40"
    >
      {value === undefined ? (
        <Skeleton className="h-7 w-8" />
      ) : (
        <span
          className={cx(
            "text-2xl font-semibold tabular-nums",
            tone === "good" && value > 0 && "text-good",
            tone === "warn" && value > 0 && "text-warn",
            tone === "accent" && value > 0 && "text-accent-ink",
          )}
        >
          {value}
        </span>
      )}
      <span className="text-xs text-muted">{label}</span>
    </Link>
  );
}

export function ReviewScreen() {
  const { stats, refreshStats, hidden } = useAppState();
  const list = useLoad(() => api.jobs("review"), "review");
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);

  const refresh = () => {
    list.reload();
    refreshStats();
  };

  return (
    <Page>
      <PageHeader
        title="To apply"
        subtitle={jobs ? (jobs.length ? `${jobs.length} kit${jobs.length === 1 ? "" : "s"} ready, best first` : "All caught up") : "Loading…"}
        actions={<RefreshButton onClick={refresh} spinning={list.loading && !!list.data} />}
      />

      {stats?.dryRun && (
        <Link href="/settings" className="mb-3 flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-sm text-warn">
          <FlaskConical size={18} aria-hidden className="shrink-0" />
          <span>
            <strong className="font-semibold">Dry run is ON</strong> — nothing is emailed.
          </span>
        </Link>
      )}

      <div className="mb-5 grid grid-cols-4 gap-2">
        <StatTile label="To apply" value={stats?.counts.review} href="/" tone="accent" />
        <StatTile label="Queued" value={stats?.counts.queued} href="/queued" tone="warn" />
        <StatTile label="Applied" value={stats?.counts.applied} href="/applied" />
        <StatTile label="Replies" value={stats?.counts.replied} href="/applied" tone="good" />
      </div>

      {list.error && (!list.data || list.stale) ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : !jobs ? (
        <ListSkeleton />
      ) : jobs.length === 0 ? (
        <EmptyState icon={<PartyPopper size={26} aria-hidden />} title="Nothing to apply to right now" text="New kits show up after each run (06:00, 11:00, 15:00, 19:00). Take a break.">
          <Link href="/explore" className={buttonClass("secondary", "md")}>
            Explore other jobs
          </Link>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {jobs.map((j) => (
            <li key={j.id}>
              <JobCard job={j} />
            </li>
          ))}
        </ul>
      )}

      {stats && stats.counts.newToday > 0 && jobs && jobs.length > 0 && (
        <p className="mt-4 text-center text-xs text-muted">
          <Chip tone="accent">{stats.counts.newToday} new</Chip> in the last 24 h
        </p>
      )}
    </Page>
  );
}
