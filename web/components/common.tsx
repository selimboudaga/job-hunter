import { CircleAlert, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { scoreBand } from "@/lib/format";
import type { JobStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

/** Translucent white panel (see the `surface` utility in globals.css). */
export function Panel({ className, children, ...props }: React.ComponentProps<"section">) {
  return (
    <section className={cn("surface", className)} {...props}>
      {children}
    </section>
  );
}

/** Title row inside a panel: title, optional one-line description, optional action on the right. */
export function PanelHeader({
  title,
  description,
  action,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start gap-3 px-5 pt-5 pb-4", className)}>
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] leading-snug text-slate-500">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, text, children }: { icon: React.ReactNode; title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="mb-4 flex size-11 items-center justify-center rounded-xl border border-slate-200/80 bg-white text-slate-400 shadow-xs [&>svg]:size-5">
        {icon}
      </span>
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {text && <p className="mt-1 max-w-sm text-[13px] text-slate-500">{text}</p>}
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-12 text-center">
      <span className="mb-4 flex size-11 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600">
        <CircleAlert className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-semibold text-slate-900">Could not load</p>
      <p className="mt-1 max-w-sm text-[13px] text-slate-500">{message}</p>
      {onRetry && (
        <Button variant="outline" className="mt-5" onClick={onRetry}>
          <RotateCw />
          Try again
        </Button>
      )}
    </div>
  );
}

/** Score in a small pill: ≥70 (auto-send) emerald, ≥50 (review) indigo, below slate. */
export function ScorePill({ score, size = "sm", className }: { score: number | null; size?: "sm" | "lg"; className?: string }) {
  const band = scoreBand(score);
  return (
    <span
      aria-label={score === null ? "Not scored" : `Score ${score}`}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums ring-1 ring-inset",
        size === "sm" ? "h-6 min-w-9 px-2 text-xs" : "h-8 min-w-11 px-2.5 text-sm",
        band === "good" && "bg-emerald-50 text-emerald-700 ring-emerald-600/15",
        band === "mid" && "bg-indigo-50 text-indigo-700 ring-indigo-600/15",
        band === "low" && "bg-slate-100 text-slate-600 ring-slate-500/10",
        band === "none" && "bg-slate-50 text-slate-400 ring-slate-300/40",
        className,
      )}
    >
      {score ?? "–"}
    </span>
  );
}

const STATUS_TONE: Partial<Record<JobStatus, "good" | "warn" | "bad">> = {
  Replied: "good",
  Interview: "good",
  Offer: "good",
  Queued: "warn",
  Rejected: "bad",
};

const STATUS_LABEL: Partial<Record<JobStatus, string>> = {
  Review: "To apply",
  Sent: "Applied",
  "Followed-up": "Followed up",
};

/** Status as a quiet label with a dot; color only when it means something. */
export function StatusBadge({ status, className }: { status: JobStatus; className?: string }) {
  const tone = STATUS_TONE[status];
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium whitespace-nowrap",
        tone === "good" && "border-emerald-200 bg-emerald-50 text-emerald-700",
        tone === "warn" && "border-amber-200 bg-amber-50 text-amber-800",
        tone === "bad" && "border-rose-200 bg-rose-50 text-rose-700",
        !tone && "border-slate-200 bg-white text-slate-600",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          tone === "good" && "bg-emerald-500",
          tone === "warn" && "bg-amber-500",
          tone === "bad" && "bg-rose-500",
          !tone && "bg-slate-400",
        )}
      />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-label="Loading" className="divide-y divide-slate-100">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="h-6 w-9 rounded-full bg-slate-200/60" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5 bg-slate-200/60" />
            <Skeleton className="h-3 w-1/4 bg-slate-200/50" />
          </div>
          <Skeleton className="hidden h-3 w-24 bg-slate-200/50 sm:block" />
        </div>
      ))}
    </div>
  );
}
