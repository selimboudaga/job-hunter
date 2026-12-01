"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Compass, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAppState, visibleJobs } from "../AppState";
import { EmptyState, ErrorState, ListSkeleton, Panel } from "../common";
import { useLoad, useNow } from "../hooks";
import { JobList } from "../jobs/JobList";
import { Segmented } from "../Segmented";
import { Page, PageHeader, RefreshButton } from "../shell/PageHeader";

const MIN_SCORES = [
  { value: "0", label: "All" },
  { value: "40", label: "40+" },
  { value: "50", label: "50+" },
];

function ExploreBody({ initialQ }: { initialQ: string }) {
  const { hidden } = useAppState();
  const [input, setInput] = useState(initialQ);
  const [q, setQ] = useState(initialQ);
  const [minScore, setMinScore] = useState("0");
  const now = useNow(60_000);

  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  const list = useLoad(() => api.jobs("explore", { q, minScore: Number(minScore) }), `${q}|${minScore}`);
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);

  return (
    <>
      <PageHeader
        title="Explore"
        subtitle="Scored jobs without a kit (below the review threshold)"
        search={false}
        actions={<RefreshButton onClick={list.reload} spinning={list.loading && !!list.data} />}
      />
      <Page>
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative block sm:w-80">
            <span className="sr-only">Search title or company</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoFocus={!!initialQ}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search title or company"
              className="h-10 w-full rounded-xl border border-slate-200/80 bg-white/80 pr-10 pl-9 text-base text-slate-900 shadow-xs outline-none placeholder:text-slate-400 focus:border-indigo-300 focus:ring-3 focus:ring-indigo-500/15 sm:h-9 sm:text-sm"
            />
            {input && (
              <button
                type="button"
                onClick={() => setInput("")}
                aria-label="Clear search"
                className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </label>
          <div className="flex items-center gap-3">
            <Segmented label="Minimum score" value={minScore} onChange={setMinScore} options={MIN_SCORES} />
            {jobs && (
              <p className="text-[13px] text-slate-500 tabular-nums" aria-live="polite">
                {jobs.length} job{jobs.length === 1 ? "" : "s"}
              </p>
            )}
          </div>
        </div>

        <Panel className="overflow-hidden">
          {list.error && (!list.data || list.stale) ? (
            <ErrorState message={list.error} onRetry={list.reload} />
          ) : !jobs ? (
            <ListSkeleton />
          ) : jobs.length === 0 ? (
            <EmptyState icon={<Compass />} title={q ? `No match for "${q}"` : "Nothing here yet"} text="Try another word or a lower minimum score." />
          ) : (
            <JobList jobs={jobs} variant="explore" now={now} dimmed={list.stale} />
          )}
        </Panel>
      </Page>
    </>
  );
}

function ExploreWithQuery() {
  const q = useSearchParams().get("q") ?? "";
  return <ExploreBody key={q} initialQ={q} />;
}

/** `?q=` comes from the header search on other pages. Search params are read inside Suspense (Cache Components). */
export function ExploreScreen() {
  return (
    <Suspense fallback={<ExploreBody initialQ="" />}>
      <ExploreWithQuery />
    </Suspense>
  );
}
