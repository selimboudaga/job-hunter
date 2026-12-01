"use client";

import { useState } from "react";
import { Archive, Send } from "lucide-react";
import { api } from "@/lib/api";
import { formatTunis, timeAgo } from "@/lib/format";
import type { JobCard as JobCardData, JobStatus } from "@/lib/types";
import { useAppState, visibleJobs } from "../AppState";
import { useLoad } from "../hooks";
import { JobCard } from "../JobCard";
import { Page, PageHeader } from "../PageHeader";
import { EmptyState, ErrorState, ListSkeleton, RefreshButton, SectionTitle, cx } from "../ui";

const GROUPS: { title: string; statuses: JobStatus[] }[] = [
  { title: "Replied", statuses: ["Replied"] },
  { title: "Interview & offer", statuses: ["Interview", "Offer"] },
  { title: "Waiting for a reply", statuses: ["Sent", "Followed-up"] },
];

function AppliedFooter({ job }: { job: JobCardData }) {
  if (job.lastReplyAt) return <p className="text-sm text-good">Reply {timeAgo(job.lastReplyAt)}</p>;
  return <p className="text-sm text-muted">Updated {formatTunis(job.updatedAt)}</p>;
}

export function AppliedScreen() {
  const { refreshStats, hidden } = useAppState();
  const [archive, setArchive] = useState(false);
  const view = archive ? "archive" : "applied";
  const list = useLoad(() => api.jobs(view), view);
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);

  return (
    <Page>
      <PageHeader
        title={archive ? "Archive" : "Applied"}
        subtitle={archive ? "Rejected and closed" : "Track replies, interviews and offers"}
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

      <div role="tablist" aria-label="Show" className="mb-4 grid grid-cols-2 rounded-xl bg-surface-2 p-1">
        {[
          { on: !archive, label: "Active", set: false },
          { on: archive, label: "Archive", set: true },
        ].map((t) => (
          <button
            key={t.label}
            type="button"
            role="tab"
            aria-selected={t.on}
            onClick={() => setArchive(t.set)}
            className={cx("min-h-10 rounded-lg text-sm font-medium transition-colors", t.on ? "bg-surface text-fg shadow-card" : "text-muted hover:text-fg")}
          >
            {t.label}
          </button>
        ))}
      </div>

      {list.error && (!list.data || list.stale) ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : !jobs || list.stale ? (
        <ListSkeleton rows={3} />
      ) : jobs.length === 0 ? (
        archive ? (
          <EmptyState icon={<Archive size={26} aria-hidden />} title="Archive is empty" text="Rejected and closed applications end up here." />
        ) : (
          <EmptyState icon={<Send size={26} aria-hidden />} title="No applications yet" text='Jobs you mark as "applied" and emails sent by the bot show up here.' />
        )
      ) : archive ? (
        <ul className="space-y-3">
          {jobs.map((j) => (
            <li key={j.id}>
              <JobCard job={j} showStatus footer={<AppliedFooter job={j} />} />
            </li>
          ))}
        </ul>
      ) : (
        GROUPS.map((g) => {
          const items = jobs.filter((j) => g.statuses.includes(j.status));
          if (!items.length) return null;
          return (
            <section key={g.title} aria-label={g.title}>
              <SectionTitle count={items.length}>{g.title}</SectionTitle>
              <ul className="space-y-3">
                {items.map((j) => (
                  <li key={j.id}>
                    <JobCard job={j} showStatus footer={<AppliedFooter job={j} />} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </Page>
  );
}
