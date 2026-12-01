"use client";

import { useEffect, useState } from "react";
import { Compass, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAppState, visibleJobs } from "../AppState";
import { useLoad } from "../hooks";
import { JobCard } from "../JobCard";
import { Page, PageHeader } from "../PageHeader";
import { EmptyState, ErrorState, ListSkeleton, RefreshButton, cx } from "../ui";

const MIN_SCORES = [
  { value: 0, label: "All" },
  { value: 40, label: "40+" },
  { value: 55, label: "55+" },
];

export function ExploreScreen() {
  const { hidden } = useAppState();
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [minScore, setMinScore] = useState(0);

  // Debounce typing.
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  const list = useLoad(() => api.jobs("explore", { q, minScore }), `${q}|${minScore}`);
  const jobs = visibleJobs(list.data, hidden, list.fetchedAt);

  return (
    <Page>
      <PageHeader
        title="Explore"
        subtitle="Scored jobs without a kit (below the review threshold)"
        actions={<RefreshButton onClick={list.reload} spinning={list.loading && !!list.data} />}
      />

      <div className="mb-4 space-y-3">
        <label className="relative block">
          <span className="sr-only">Search title or company</span>
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search title or company"
            className="min-h-12 w-full rounded-xl border border-line bg-surface pl-11 pr-11 text-base shadow-card outline-none placeholder:text-muted focus:border-accent"
          />
          {input && (
            <button
              type="button"
              onClick={() => setInput("")}
              aria-label="Clear search"
              className="absolute right-1 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-fg"
            >
              <X size={18} aria-hidden />
            </button>
          )}
        </label>

        <div role="radiogroup" aria-label="Minimum score" className="grid grid-cols-3 rounded-xl bg-surface-2 p-1">
          {MIN_SCORES.map((m) => {
            const on = minScore === m.value;
            return (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setMinScore(m.value)}
                className={cx("min-h-10 rounded-lg text-sm font-medium transition-colors", on ? "bg-surface text-fg shadow-card" : "text-muted hover:text-fg")}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {list.error && (!list.data || list.stale) ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : !jobs ? (
        <ListSkeleton />
      ) : jobs.length === 0 ? (
        <EmptyState icon={<Compass size={26} aria-hidden />} title={q ? `No match for "${q}"` : "Nothing here yet"} text="Try another word or a lower minimum score." />
      ) : (
        <>
          <p className="mb-2 text-sm text-muted" aria-live="polite">
            {jobs.length} job{jobs.length === 1 ? "" : "s"}
          </p>
          <ul className={cx("space-y-3 transition-opacity", list.stale && "opacity-60")}>
            {jobs.map((j) => (
              <li key={j.id}>
                <JobCard job={j} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}
