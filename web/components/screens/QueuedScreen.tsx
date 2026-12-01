"use client";

import { Clock, X } from "lucide-react";
import { api } from "@/lib/api";
import { countdown, formatTunis } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { useAppState, visibleJobs } from "../AppState";
import { EmptyState, ErrorState, ListSkeleton, Panel } from "../common";
import { useLoad, useNow } from "../hooks";
import { JobList } from "../jobs/JobList";
import { useJobActions } from "../jobs/useJobActions";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

export function QueuedScreen() {
  const { stats, refreshStats, hidden } = useAppState();
  const list = useLoad(() => api.jobs("queued"), "queued");
  const now = useNow(1000);
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);
  const { cancelEmail, isBusy } = useJobActions();

  const cancel = async (j: { id: string; company: string }) => {
    if (await cancelEmail(j)) list.reload();
  };

  return (
    <>
      <PageHeader
        title="Queued"
        subtitle={stats?.dryRun ? "Dry run: these are logged, not emailed" : "Emails waiting to be sent from Gmail"}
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
            <ListSkeleton rows={2} />
          ) : jobs.length === 0 ? (
            <EmptyState icon={<Clock />} title="No emails waiting" text="Auto-send emails show up here with a 2-hour window to cancel them." />
          ) : (
            <JobList
              jobs={jobs}
              variant="queued"
              now={now}
              actionsAlwaysVisible
              actionsWidth="6rem"
              actions={(j) => (
                <Button variant="outline" size="sm" className="text-rose-600 hover:text-rose-700" disabled={isBusy(j.id, "cancel")} onClick={() => cancel(j)}>
                  <X />
                  Cancel
                </Button>
              )}
              mobileFooter={(j) => (
                <div className="flex items-center gap-3 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2">
                  <Clock className="size-4 shrink-0 text-amber-600" aria-hidden />
                  <p className="min-w-0 flex-1 text-[13px]">
                    <span className="font-semibold text-amber-800 tabular-nums">{countdown(j.sendAfter, now)}</span>
                    <span className="text-slate-600"> · {formatTunis(j.sendAfter, now)}</span>
                  </p>
                  <Button variant="outline" size="sm" className="text-rose-600" disabled={isBusy(j.id, "cancel")} onClick={() => cancel(j)}>
                    Cancel
                  </Button>
                </div>
              )}
            />
          )}
        </Panel>
      </Page>
    </>
  );
}
