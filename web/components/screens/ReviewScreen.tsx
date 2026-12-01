"use client";

import Link from "next/link";
import { Check, Inbox, X } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useAppState, visibleJobs } from "../AppState";
import { EmptyState, ErrorState, ListSkeleton, Panel } from "../common";
import { useLoad, useNow } from "../hooks";
import { JobList, RowAction } from "../jobs/JobList";
import { useJobActions } from "../jobs/useJobActions";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

export function ReviewScreen() {
  const { stats, refreshStats, hidden } = useAppState();
  const list = useLoad(() => api.jobs("review"), "review");
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);
  const now = useNow(60_000);
  const { run, isBusy } = useJobActions();

  const subtitle = jobs
    ? jobs.length
      ? `${jobs.length} apply kit${jobs.length === 1 ? "" : "s"} ready, best match first${stats?.counts.newToday ? ` · ${stats.counts.newToday} new today` : ""}`
      : "All caught up"
    : "Loading…";

  return (
    <>
      <PageHeader
        title="To apply"
        subtitle={subtitle}
        actions={
          <RefreshButton
            onClick={() => {
              list.reload();
              refreshStats();
            }}
            spinning={list.loading && !!list.data}
          />
        }
      />
      <Page>
        <Panel className="overflow-hidden">
          {list.error && (!list.data || list.stale) ? (
            <ErrorState message={list.error} onRetry={list.reload} />
          ) : !jobs ? (
            <ListSkeleton />
          ) : jobs.length === 0 ? (
            <EmptyState icon={<Inbox />} title="Nothing to apply to right now" text="New kits arrive after each run (06:00, 11:00, 15:00, 19:00 Tunis time).">
              <Button asChild variant="outline">
                <Link href="/explore">Explore other jobs</Link>
              </Button>
            </EmptyState>
          ) : (
            <JobList
              jobs={jobs}
              variant="review"
              now={now}
              actions={(j) => (
                <>
                  <RowAction label="Mark as applied" tone="primary" disabled={isBusy(j.id, "applied")} onClick={() => run(j, "applied", true)}>
                    <Check />
                  </RowAction>
                  <RowAction label="Not interested" tone="danger" disabled={isBusy(j.id, "not_interested")} onClick={() => run(j, "not_interested", true)}>
                    <X />
                  </RowAction>
                </>
              )}
            />
          )}
        </Panel>
        {jobs && jobs.length > 0 && (
          <p className="mt-3 px-1 text-xs text-slate-500">Open a job to copy its cover letter and email, then mark it as applied.</p>
        )}
      </Page>
    </>
  );
}
