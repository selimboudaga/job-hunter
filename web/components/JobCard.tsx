import Link from "next/link";
import { FileText, MapPin, MessageSquare } from "lucide-react";
import type { JobCard as JobCardData } from "@/lib/types";
import { timeAgo } from "@/lib/format";
import { Card, Chip, ScoreBadge, StatusChip, workModeTone } from "./ui";

/**
 * One job in a list. The whole card is a link to the detail page (stretched link), so extra controls passed in
 * `footer` must be `relative z-10` to stay clickable.
 */
export function JobCard({ job, footer, showStatus }: { job: JobCardData; footer?: React.ReactNode; showStatus?: boolean }) {
  const posted = timeAgo(job.postedAt);
  return (
    <Card className="relative transition-colors hover:border-accent/40 focus-within:border-accent/60">
      <div className="flex gap-3 p-4">
        <ScoreBadge score={job.score} />
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold leading-snug">
            <Link href={`/jobs/${encodeURIComponent(job.id)}`} className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none">
              {job.title}
            </Link>
          </h3>
          <p className="truncate text-sm text-muted">{job.company}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {job.location && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <MapPin size={13} aria-hidden className="shrink-0" />
                <span className="truncate">{job.location}</span>
              </span>
            )}
            {job.workMode && <Chip tone={workModeTone(job.workMode)}>{job.workMode}</Chip>}
            {showStatus && <StatusChip status={job.status} />}
            {posted && <span>· {posted}</span>}
          </div>
          {job.salary && <p className="mt-1.5 text-xs font-medium text-good">{job.salary}</p>}
        </div>
        <div className="flex flex-col items-end gap-1.5 text-muted">
          {job.hasPdf && (
            <span title="Cover letter PDF ready" aria-label="Cover letter PDF ready">
              <FileText size={18} aria-hidden />
            </span>
          )}
          {job.lastReplyAt && (
            <span className="text-good" title="Reply received" aria-label="Reply received">
              <MessageSquare size={18} aria-hidden />
            </span>
          )}
        </div>
      </div>
      {footer && <div className="relative z-10 border-t border-line px-4 py-2.5">{footer}</div>}
    </Card>
  );
}
