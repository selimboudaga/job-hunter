import { LoaderCircle, RefreshCw } from "lucide-react";
import type { JobStatus, WorkMode } from "@/lib/types";
import { scoreBand } from "@/lib/format";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/* ---------- Buttons ---------- */

type Size = "sm" | "md" | "lg" | "bar"; // bar: one-line, tight padding (sticky action bar, status rows)
type Variant = "primary" | "secondary" | "ghost" | "danger" | "good";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover shadow-card",
  secondary: "bg-surface text-fg border border-line hover:bg-surface-2 shadow-card",
  ghost: "text-fg hover:bg-surface-2",
  danger: "bg-surface text-bad border border-line hover:bg-bad-soft",
  good: "bg-good-soft text-good border border-transparent hover:brightness-95",
};

export function buttonClass(variant: Variant = "secondary", size: Size = "md", extra?: string): string {
  return cx(
    "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors select-none",
    "disabled:opacity-50 disabled:pointer-events-none active:scale-[0.98]",
    size === "lg" && "min-h-12 px-5 text-base",
    size === "md" && "min-h-11 px-4 text-[15px]",
    size === "sm" && "min-h-9 px-3 text-sm",
    size === "bar" && "min-h-12 px-3 text-[15px] whitespace-nowrap",
    VARIANTS[variant],
    extra,
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  busy = false,
  className,
  children,
  disabled,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; busy?: boolean }) {
  return (
    <button type="button" className={buttonClass(variant, size, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex size-11 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function RefreshButton({ onClick, spinning }: { onClick: () => void; spinning?: boolean }) {
  return (
    <IconButton label="Refresh" onClick={onClick} disabled={spinning}>
      <RefreshCw size={20} className={spinning ? "animate-spin" : undefined} aria-hidden />
    </IconButton>
  );
}

/* ---------- Badges & chips ---------- */

const TONES = {
  accent: "bg-accent-soft text-accent-ink",
  good: "bg-good-soft text-good",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  neutral: "bg-neutral-soft text-neutral",
} as const;
export type Tone = keyof typeof TONES;

export function Chip({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone], className)}>
      {children}
    </span>
  );
}

export function ScoreBadge({ score, size = "md" }: { score: number | null; size?: "md" | "lg" }) {
  const band = scoreBand(score);
  const tone = band === "good" ? TONES.good : band === "mid" ? TONES.accent : TONES.neutral;
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-xl font-semibold tabular-nums",
        size === "lg" ? "size-14 text-xl" : "size-11 text-base",
        tone,
      )}
      aria-label={score === null ? "Not scored" : `Score ${score} out of 100`}
      title={score === null ? "Not scored" : `Score ${score}/100`}
    >
      {score ?? "–"}
    </span>
  );
}

export function workModeTone(mode: WorkMode): Tone {
  return mode === "Remote" ? "accent" : "neutral";
}

export function statusTone(status: JobStatus): Tone {
  switch (status) {
    case "Sent":
    case "Followed-up":
    case "Replied":
    case "Interview":
    case "Offer":
      return "good";
    case "Queued":
      return "warn";
    case "Rejected":
      return "bad";
    case "Review":
      return "accent";
    default:
      return "neutral";
  }
}

export function StatusChip({ status }: { status: JobStatus }) {
  const label = status === "Review" ? "To apply" : status === "Sent" ? "Applied" : status;
  return <Chip tone={statusTone(status)}>{label}</Chip>;
}

/* ---------- Surfaces ---------- */

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("rounded-xl border border-line bg-surface shadow-card", className)} {...rest}>
      {children}
    </div>
  );
}

export function SectionTitle({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="mb-2 mt-6 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted first:mt-0">
      {children}
      {count !== undefined && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs tabular-nums">{count}</span>}
    </h2>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-surface-2", className)} aria-hidden />;
}

export function CardSkeleton() {
  return (
    <Card className="flex gap-3 p-4">
      <Skeleton className="size-11 rounded-xl" />
      <div className="flex-1 space-y-2 py-0.5">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3.5 w-1/2" />
        <Skeleton className="h-3.5 w-1/3" />
      </div>
    </Card>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, text, children }: { icon: React.ReactNode; title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-accent-soft text-accent-ink">{icon}</div>
      <p className="text-base font-semibold">{title}</p>
      {text && <p className="mt-1 max-w-xs text-sm text-muted">{text}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card className="flex flex-col items-center gap-3 border-bad/30 p-6 text-center" role="alert">
      <p className="text-sm text-bad">{message}</p>
      <Button size="sm" onClick={onRetry}>
        Try again
      </Button>
    </Card>
  );
}
