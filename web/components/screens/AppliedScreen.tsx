"use client";

import { useState } from "react";
import { Archive, Send } from "lucide-react";
import { api } from "@/lib/api";
import type { JobStatus } from "@/lib/types";
import { useAppState, visibleJobs } from "../AppState";
import { EmptyState, ErrorState, ListSkeleton, Panel } from "../common";
import { useLoad, useNow } from "../hooks";
import { JobList } from "../jobs/JobList";
import { Segmented } from "../Segmented";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

const GROUPS: { title: string; hint: string; statuses: JobStatus[] }[] = [
  { title: "Replied", hint: "Answer these first", statuses: ["Replied"] },
  { title: "Interview & offer", hint: "In progress", statuses: ["Interview", "Offer"] },
  { title: "Waiting for a reply", hint: "One follow-up is sent after 7 days, closed after 14", statuses: ["Sent", "Followed-up"] },
];

type Tab = "applied" | "archive";

export function AppliedScreen() {
  const { refreshStats, hidden } = useAppState();
  const [tab, setTab] = useState<Tab>("applied");
  const list = useLoad(() => api.jobs(tab), tab);
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);
  const now = useNow(60_000);
  const archive = tab === "archive";

  let body: React.ReactNode;
  if (list.error && (!list.data || list.stale)) {
    body = (
      <Panel>
        <ErrorState message={list.error} onRetry={list.reload} />
      </Panel>
    );
  } else if (!jobs || list.stale) {
    body = (
      <Panel className="overflow-hidden">
        <ListSkeleton rows={4} />
      </Panel>
    );
  } else if (jobs.length === 0) {
    body = (
      <Panel>
        {archive ? (
          <EmptyState icon={<Archive />} title="Archive is empty" text="Rejected and closed applications end up here." />
        ) : (
          <EmptyState icon={<Send />} title="No applications yet" text='Jobs you mark as "applied" and emails sent by the bot show up here.' />
        )}
      </Panel>
    );
  } else if (archive) {
    body = (
      <Panel className="overflow-hidden">
        <JobList jobs={jobs} variant="applied" now={now} />
      </Panel>
    );
  } else {
    body = (
      <div className="space-y-6">
        {GROUPS.map((g) => {
          const items = jobs.filter((j) => g.statuses.includes(j.status));
          if (!items.length) return null;
          return (
            <section key={g.title} aria-label={g.title}>
              <div className="mb-2.5 flex items-baseline gap-2 px-1">
                <h2 className="text-sm font-semibold text-slate-900">{g.title}</h2>
                <span className="text-sm text-slate-400 tabular-nums">{items.length}</span>
                <span className="ml-auto hidden text-xs text-slate-500 sm:block">{g.hint}</span>
              </div>
              <Panel className="overflow-hidden">
                <JobList jobs={items} variant="applied" now={now} />
              </Panel>
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <>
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
      <Page>
        <div className="mb-5 flex items-center gap-3">
          <Segmented
            label="Show"
            value={tab}
            onChange={setTab}
            options={[
              { value: "applied", label: "Active" },
              { value: "archive", label: "Archive" },
            ]}
          />
          {jobs && !list.stale && (
            <p className="text-[13px] text-slate-500 tabular-nums" aria-live="polite">
              {jobs.length} job{jobs.length === 1 ? "" : "s"}
            </p>
          )}
        </div>
        {body}
      </Page>
    </>
  );
}
