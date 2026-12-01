"use client";

import Link from "next/link";
import { ChevronRight, FileText, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { countdown, formatTunis, timeAgo } from "@/lib/format";
import type { JobCard } from "@/lib/types";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ScorePill, StatusBadge } from "../common";

export type ListVariant = "review" | "explore" | "queued" | "applied" | "compact";

interface Column {
  key: string;
  header: string;
  width: string; // grid track
  className?: string;
  cell: (j: JobCard, now: number) => React.ReactNode;
}

const dash = <span className="text-slate-300">—</span>;

const COL = {
  score: { key: "score", header: "Score", width: "3.5rem", cell: (j) => <ScorePill score={j.score} /> },
  role: {
    key: "role",
    header: "Role",
    width: "minmax(0,2.6fr)",
    cell: (j) => (
      <div className="min-w-0">
        <Link
          href={`/jobs/${encodeURIComponent(j.id)}`}
          className="block truncate text-sm font-medium text-slate-900 outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-indigo-500/40"
        >
          {j.title}
        </Link>
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] text-slate-500">
          <span className="truncate">{j.company}</span>
          {j.hasPdf && <FileText className="size-3.5 shrink-0 text-slate-400" aria-label="Cover letter PDF ready" />}
          {j.lastReplyAt && <MessageSquare className="size-3.5 shrink-0 text-emerald-600" aria-label="Reply received" />}
        </p>
      </div>
    ),
  },
  location: {
    key: "location",
    header: "Location",
    width: "minmax(0,1.3fr)",
    cell: (j) => <span className="block truncate text-[13px] text-slate-600">{j.location || dash}</span>,
  },
  mode: { key: "mode", header: "Mode", width: "5.5rem", cell: (j) => <span className="text-[13px] text-slate-600">{j.workMode || dash}</span> },
  posted: {
    key: "posted",
    header: "Posted",
    width: "6.5rem",
    cell: (j, now) => <span className="text-[13px] whitespace-nowrap text-slate-500 tabular-nums">{j.postedAt ? timeAgo(j.postedAt, now) : dash}</span>,
  },
  salary: {
    key: "salary",
    header: "Salary",
    width: "minmax(0,1fr)",
    cell: (j) => <span className="block truncate text-[13px] text-slate-600 tabular-nums">{j.salary || dash}</span>,
  },
  status: { key: "status", header: "Status", width: "7.5rem", cell: (j) => <StatusBadge status={j.status} /> },
  activity: {
    key: "activity",
    header: "Last activity",
    width: "9rem",
    cell: (j, now) =>
      j.lastReplyAt ? (
        <span className="text-[13px] whitespace-nowrap text-emerald-700">Reply {timeAgo(j.lastReplyAt, now)}</span>
      ) : (
        <span className="text-[13px] whitespace-nowrap text-slate-500">Updated {timeAgo(j.updatedAt, now)}</span>
      ),
  },
  sends: {
    key: "sends",
    header: "Sends in",
    width: "10rem",
    cell: (j, now) => (
      <span className="text-[13px] whitespace-nowrap">
        <span className="font-medium text-amber-700 tabular-nums">{countdown(j.sendAfter, now)}</span>
        <span className="block text-xs text-slate-500">{formatTunis(j.sendAfter, now)}</span>
      </span>
    ),
  },
} satisfies Record<string, Column>;

const COLUMNS: Record<ListVariant, Column[]> = {
  review: [COL.score, COL.role, COL.location, COL.mode, COL.posted, COL.salary],
  explore: [COL.score, COL.role, COL.location, COL.mode, COL.posted, COL.salary],
  compact: [COL.score, COL.role, COL.location, COL.mode, COL.posted],
  queued: [COL.score, COL.role, COL.location, COL.mode, COL.sends],
  applied: [COL.score, COL.role, COL.status, COL.location, COL.activity],
};

function mobileMeta(j: JobCard, variant: ListVariant, now: number): string {
  const parts = [j.location, j.workMode];
  if (variant === "applied") parts.push(j.lastReplyAt ? `reply ${timeAgo(j.lastReplyAt, now)}` : `updated ${timeAgo(j.updatedAt, now)}`);
  else if (variant !== "queued" && j.postedAt) parts.push(timeAgo(j.postedAt, now));
  return parts.filter(Boolean).join(" · ");
}

/**
 * Job list: a column grid on large screens (row actions appear on hover/focus), compact rows on phones/tablets.
 * Each row is a link to the job (stretched link); `actions` must stay clickable, so they sit above it (z-10).
 */
export function JobList({
  jobs,
  variant,
  now,
  actions,
  mobileFooter,
  actionsAlwaysVisible,
  dimmed,
  actionsWidth = "4.5rem",
}: {
  jobs: JobCard[];
  variant: ListVariant;
  now: number;
  actions?: (j: JobCard) => React.ReactNode;
  mobileFooter?: (j: JobCard) => React.ReactNode;
  actionsAlwaysVisible?: boolean;
  dimmed?: boolean;
  /** Fixed width of the actions column, so every row (and the header) shares the same grid tracks. */
  actionsWidth?: string;
}) {
  const cols = COLUMNS[variant];
  const template = [...cols.map((c) => c.width), actions ? actionsWidth : "1.25rem"].join(" ");

  return (
    <div className={cn("transition-opacity", dimmed && "opacity-60")}>
      {/* Large screens: columns */}
      <div className="hidden lg:block" role="table" aria-label="Jobs">
        <div
          role="row"
          className="grid items-center gap-4 border-b border-slate-200/70 px-5 py-2.5 text-xs font-medium text-slate-500"
          style={{ gridTemplateColumns: template }}
        >
          {cols.map((c) => (
            <span role="columnheader" key={c.key} className={c.key === "score" ? "text-center" : undefined}>
              {c.header}
            </span>
          ))}
          <span role="columnheader" className="sr-only">
            Actions
          </span>
        </div>
        <div role="rowgroup" className="divide-y divide-slate-100">
          {jobs.map((j) => (
            <div
              key={j.id}
              role="row"
              className="group relative grid min-h-16 items-center gap-4 px-5 py-2.5 transition-colors hover:bg-slate-50/80"
              style={{ gridTemplateColumns: template }}
            >
              {cols.map((c) => (
                <div role="cell" key={c.key} className={cn("min-w-0", c.key === "score" && "flex justify-center")}>
                  {c.cell(j, now)}
                </div>
              ))}
              {actions ? (
                <div
                  role="cell"
                  className={cn(
                    "relative z-10 flex items-center justify-end gap-1 transition-opacity",
                    !actionsAlwaysVisible && "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
                  )}
                >
                  {actions(j)}
                </div>
              ) : (
                <ChevronRight className="size-4 text-slate-300 transition-colors group-hover:text-slate-500" aria-hidden />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Phones / tablets: compact rows */}
      <ul className="divide-y divide-slate-100 lg:hidden">
        {jobs.map((j) => (
          <li key={j.id} className="relative px-4 py-3.5 transition-colors active:bg-slate-50 sm:px-5">
            <div className="flex items-start gap-3">
              <ScorePill score={j.score} className="mt-px" />
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                  <Link
                    href={`/jobs/${encodeURIComponent(j.id)}`}
                    className="line-clamp-2 flex-1 text-[15px] leading-snug font-medium text-slate-900 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-indigo-500/40"
                  >
                    {j.title}
                  </Link>
                  {variant === "applied" && <StatusBadge status={j.status} className="h-5 px-1.5 text-[11px]" />}
                </div>
                <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] text-slate-600">
                  <span className="truncate">{j.company}</span>
                  {j.hasPdf && <FileText className="size-3.5 shrink-0 text-slate-400" aria-label="Cover letter PDF ready" />}
                  {j.lastReplyAt && <MessageSquare className="size-3.5 shrink-0 text-emerald-600" aria-label="Reply received" />}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-500">{mobileMeta(j, variant, now)}</p>
                {j.salary && variant !== "applied" && <p className="mt-1 text-xs font-medium text-slate-700 tabular-nums">{j.salary}</p>}
                {mobileFooter && <div className="relative z-10 mt-3">{mobileFooter(j)}</div>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Small icon button with a tooltip, for row actions. */
export function RowAction({
  label,
  onClick,
  children,
  disabled,
  tone,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  tone?: "primary" | "danger";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          className={cn(
            "flex size-8 items-center justify-center rounded-lg border border-transparent text-slate-500 transition-colors hover:border-slate-200 hover:bg-white hover:text-slate-900 disabled:opacity-50 [&>svg]:size-4",
            tone === "primary" && "hover:text-indigo-700",
            tone === "danger" && "hover:text-rose-600",
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
