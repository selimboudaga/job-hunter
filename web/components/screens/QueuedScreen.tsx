"use client";

import { useState } from "react";
import { Clock, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { countdown, formatTunis } from "@/lib/format";
import type { JobCard as JobCardData } from "@/lib/types";
import { useAppState, visibleJobs } from "../AppState";
import { useLoad, useNow } from "../hooks";
import { JobCard } from "../JobCard";
import { Page, PageHeader } from "../PageHeader";
import { useToast } from "../Toast";
import { Button, EmptyState, ErrorState, ListSkeleton, RefreshButton } from "../ui";

function QueuedFooter({ job, now, onCancel, busy }: { job: JobCardData; now: number; onCancel: () => void; busy: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <Clock size={16} className="shrink-0 text-warn" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <span className="font-semibold tabular-nums text-warn">{countdown(job.sendAfter, now)}</span>
        <span className="text-muted"> · sends {formatTunis(job.sendAfter, now)}</span>
      </div>
      <Button size="sm" variant="danger" onClick={onCancel} busy={busy}>
        <X size={16} aria-hidden />
        Cancel
      </Button>
    </div>
  );
}

export function QueuedScreen() {
  const { stats, refreshStats, hidden, hide, unhide } = useAppState();
  const toast = useToast();
  const list = useLoad(() => api.jobs("queued"), "queued");
  const now = useNow(1000);
  const [busyId, setBusyId] = useState<string | null>(null);
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);

  async function cancel(job: JobCardData) {
    if (!window.confirm(`Cancel the email to ${job.company}? The job goes back to "To apply".`)) return;
    setBusyId(job.id);
    hide(job.id);
    try {
      await api.cancel(job.id);
      toast("Email cancelled");
      refreshStats();
      list.reload();
    } catch (e) {
      unhide(job.id);
      toast(errorMessage(e), "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Page>
      <PageHeader
        title="Queued"
        subtitle={stats?.dryRun ? "Dry run: these will not really be emailed" : "Emails waiting to be sent from Gmail"}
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
      {list.error && (!list.data || list.stale) ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : !jobs ? (
        <ListSkeleton rows={2} />
      ) : jobs.length === 0 ? (
        <EmptyState icon={<Clock size={26} aria-hidden />} title="No emails waiting" text="Auto-send emails appear here with a 2-hour window to cancel them." />
      ) : (
        <ul className="space-y-3">
          {jobs.map((j) => (
            <li key={j.id}>
              <JobCard job={j} footer={<QueuedFooter job={j} now={now} busy={busyId === j.id} onCancel={() => cancel(j)} />} />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
