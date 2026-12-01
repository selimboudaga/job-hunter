"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Ban,
  Building,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Info,
  Mail,
  MapPin,
  MessageSquare,
  Send,
  Trophy,
  Undo2,
  X,
} from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { countdown, formatTunis, timeAgo } from "@/lib/format";
import type { JobAction, JobDetail, JobStatus } from "@/lib/types";
import { useAppState } from "../AppState";
import { copyText } from "../clipboard";
import { useLoad, useNow } from "../hooks";
import { Page, PageHeader } from "../PageHeader";
import { useToast } from "../Toast";
import { Button, Card, Chip, ErrorState, IconButton, ScoreBadge, SectionTitle, Skeleton, StatusChip, buttonClass, cx, workModeTone } from "../ui";

const APPLIED: JobStatus[] = ["Sent", "Followed-up", "Replied", "Interview", "Offer"];
const DONE: JobStatus[] = ["Rejected", "Closed"];

function useBack() {
  const router = useRouter();
  return () => {
    if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else router.push("/");
  };
}

/* ---------- Skeleton ---------- */

export function JobDetailSkeleton() {
  return (
    <Page>
      <PageHeader title={<Skeleton className="h-6 w-40" />} />
      <Card className="space-y-3 p-4" aria-label="Loading">
        <div className="flex gap-3">
          <Skeleton className="size-14 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </div>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </Card>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
      </div>
    </Page>
  );
}

/* ---------- Pieces ---------- */

function Collapsible({ title, children, defaultOpen }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="group rounded-xl border border-line bg-surface shadow-card" open={defaultOpen}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 font-semibold [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown size={20} className="text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-line px-4 py-3">{children}</div>
    </details>
  );
}

function NotesEditor({ job, onSaved }: { job: JobDetail; onSaved: (j: JobDetail) => void }) {
  const toast = useToast();
  const [text, setText] = useState(job.notes);
  const [saving, setSaving] = useState(false);
  const dirty = text !== job.notes;

  async function save() {
    setSaving(true);
    try {
      onSaved(await api.patchJob(job.id, { notes: text }));
      toast("Notes saved");
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor="notes" className="sr-only">
        Notes
      </label>
      <textarea
        id="notes"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder="Contact name, interview date, anything to remember…"
        className="w-full resize-y rounded-xl border border-line bg-bg p-3 text-base outline-none placeholder:text-muted focus:border-accent"
      />
      <div className="flex justify-end gap-2">
        {dirty && (
          <Button size="sm" variant="ghost" onClick={() => setText(job.notes)} disabled={saving}>
            Discard
          </Button>
        )}
        <Button size="sm" variant="primary" onClick={save} disabled={!dirty} busy={saving}>
          Save notes
        </Button>
      </div>
    </div>
  );
}

function TimelineItem({ icon, title, when, children, tone = "neutral" }: { icon: React.ReactNode; title: string; when?: string; children?: React.ReactNode; tone?: "good" | "warn" | "neutral" | "bad" }) {
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      <span
        className={cx(
          "z-10 flex size-8 shrink-0 items-center justify-center rounded-full",
          tone === "good" && "bg-good-soft text-good",
          tone === "warn" && "bg-warn-soft text-warn",
          tone === "bad" && "bg-bad-soft text-bad",
          tone === "neutral" && "bg-surface-2 text-muted",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-sm font-medium">
          {title}
          {when && <span className="font-normal text-muted"> · {when}</span>}
        </p>
        {children}
      </div>
    </li>
  );
}

function Timeline({ job, now }: { job: JobDetail; now: number }) {
  const a = job.application;
  const items: React.ReactNode[] = [];
  if (a?.sentAt) {
    items.push(
      <TimelineItem key="sent" icon={<Send size={15} aria-hidden />} title={a.channel === "email" ? "Email sent" : "Applied"} when={formatTunis(a.sentAt, now)} tone="good" />,
    );
  } else if (APPLIED.includes(job.status)) {
    items.push(<TimelineItem key="sent" icon={<Send size={15} aria-hidden />} title="Applied" tone="good" />);
  }
  if (a?.sendStatus === "DryRun") {
    items.push(<TimelineItem key="dry" icon={<Info size={15} aria-hidden />} title="Dry run: logged, not emailed" tone="warn" />);
  }
  if (a?.followedUpAt) {
    items.push(<TimelineItem key="fu" icon={<Mail size={15} aria-hidden />} title="Follow-up sent" when={formatTunis(a.followedUpAt, now)} tone="good" />);
  } else if (a?.followupDueAt && !a.lastReplyAt && !DONE.includes(job.status)) {
    items.push(
      <TimelineItem key="fu" icon={<CalendarClock size={15} aria-hidden />} title="Follow-up due" when={`${formatTunis(a.followupDueAt, now)} (${timeAgo(a.followupDueAt, now)})`} />,
    );
  }
  if (a?.lastReplyAt) {
    items.push(
      <TimelineItem key="reply" icon={<MessageSquare size={15} aria-hidden />} title="Reply received" when={formatTunis(a.lastReplyAt, now)} tone="good">
        {a.replySnippet && (
          <blockquote className="mt-1.5 rounded-lg border-l-2 border-good bg-good-soft/60 px-3 py-2 text-sm italic text-fg">“{a.replySnippet}”</blockquote>
        )}
      </TimelineItem>,
    );
  }
  if (job.status === "Interview" || job.status === "Offer") {
    items.push(<TimelineItem key="st" icon={<Trophy size={15} aria-hidden />} title={job.status} when={formatTunis(job.updatedAt, now)} tone="good" />);
  }
  if (job.status === "Rejected" || job.status === "Closed") {
    items.push(<TimelineItem key="st" icon={<X size={15} aria-hidden />} title={job.status} when={formatTunis(job.updatedAt, now)} tone={job.status === "Rejected" ? "bad" : "neutral"} />);
  }
  if (a?.error) {
    items.push(<TimelineItem key="err" icon={<Ban size={15} aria-hidden />} title="Send error" tone="bad"><p className="text-sm text-bad">{a.error}</p></TimelineItem>);
  }
  if (!items.length) return null;
  return (
    <ol className="relative before:absolute before:bottom-4 before:left-4 before:top-4 before:w-px before:bg-line">{items}</ol>
  );
}

/* ---------- Screen ---------- */

export function JobDetailScreen({ id }: { id: string }) {
  const toast = useToast();
  const back = useBack();
  const { refreshStats, hide, unhide } = useAppState();
  const now = useNow(1000);
  const res = useLoad(() => api.job(id), id);
  const job = res.data;
  const [busy, setBusy] = useState<string | null>(null);

  if (res.error && !job) {
    return (
      <Page>
        <PageHeader
          title="Job"
          leading={
            <IconButton label="Back" onClick={back} className="-ml-2">
              <ChevronLeft size={24} aria-hidden />
            </IconButton>
          }
        />
        <ErrorState message={res.error} onRetry={res.reload} />
      </Page>
    );
  }
  if (!job) return <JobDetailSkeleton />;

  const a = job.application;
  const postingUrl = a?.applyUrl || job.url;
  const isApplied = APPLIED.includes(job.status);
  const isDone = DONE.includes(job.status);
  const isQueued = job.status === "Queued";
  const canApply = !isApplied && !isDone && !isQueued;

  async function act(action: JobAction, opts: { confirm?: string; leave?: boolean; ok: string }) {
    if (!job) return;
    if (opts.confirm && !window.confirm(opts.confirm)) return;
    setBusy(action);
    if (opts.leave) hide(job.id);
    try {
      const next = await api.patchJob(job.id, { action });
      res.setData(next);
      if (action === "reopen") unhide(job.id);
      toast(opts.ok);
      refreshStats();
      if (opts.leave) back();
    } catch (e) {
      if (opts.leave) unhide(job.id);
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  async function cancelEmail() {
    if (!job || !window.confirm(`Cancel the email to ${job.company}? The job goes back to "To apply".`)) return;
    setBusy("cancel");
    try {
      res.setData(await api.cancel(job.id));
      toast("Email cancelled");
      refreshStats();
    } catch (e) {
      toast(errorMessage(e), "error");
      res.reload();
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string, what: string) {
    if (await copyText(text)) toast(`${what} copied`);
    else toast("Could not copy", "error");
  }

  const emailText = a ? `${a.subject}\n\n${a.body}`.trim() : "";
  const mailto =
    a?.toEmail && a.subject
      ? `mailto:${encodeURIComponent(a.toEmail)}?subject=${encodeURIComponent(a.subject)}&body=${encodeURIComponent(a.body)}`
      : "";
  const showActionBar = canApply || isQueued;

  return (
    <Page withActions={showActionBar}>
      <PageHeader
        title={job.company || "Job"}
        subtitle={<StatusChip status={job.status} />}
        leading={
          <IconButton label="Back" onClick={back} className="-ml-2">
            <ChevronLeft size={24} aria-hidden />
          </IconButton>
        }
      />

      {/* Summary */}
      <Card className="p-4">
        <div className="flex gap-3">
          <ScoreBadge score={job.score} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-snug">{job.title}</h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted">
              <Building size={14} aria-hidden className="shrink-0" />
              <span className="truncate">{job.company}</span>
            </p>
            {job.location && (
              <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted">
                <MapPin size={14} aria-hidden className="shrink-0" />
                <span className="truncate">{job.location}</span>
              </p>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {job.workMode && <Chip tone={workModeTone(job.workMode)}>{job.workMode}</Chip>}
          {job.workMode === "Remote" && job.remoteEligibility && job.remoteEligibility !== "Unknown" && <Chip tone="accent">{job.remoteEligibility}</Chip>}
          {job.seniority && <Chip>{job.seniority}</Chip>}
          {job.language && <Chip>{job.language.toUpperCase()}</Chip>}
          {job.source && <Chip>{job.source}</Chip>}
          {job.postedAt && <Chip>Posted {timeAgo(job.postedAt, now)}</Chip>}
        </div>
        {job.salary && <p className="mt-3 text-sm font-semibold text-good">{job.salary}</p>}
        {job.scoreReasons && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed">{job.scoreReasons}</p>}
        {a?.checks && (
          <p className="mt-3 flex gap-1.5 text-xs text-muted">
            <Info size={14} aria-hidden className="mt-px shrink-0" />
            <span>Not auto-sent because: {a.checks}</span>
          </p>
        )}
      </Card>

      {/* Queued email */}
      {isQueued && a && (
        <Card className="mt-4 border-warn/30 bg-warn-soft p-4">
          <p className="flex items-center gap-2 font-semibold text-warn">
            <Clock size={18} aria-hidden />
            Sends {formatTunis(a.sendAfter || job.sendAfter, now)}
          </p>
          <p className="mt-1 text-sm">
            In <span className="font-semibold tabular-nums">{countdown(a.sendAfter || job.sendAfter, now)}</span>
            {a.toEmail && (
              <>
                {" "}
                to <span className="font-medium">{a.toName ? `${a.toName} <${a.toEmail}>` : a.toEmail}</span>
              </>
            )}
          </p>
        </Card>
      )}

      {/* Applied: timeline + status */}
      {(isApplied || isDone) && (
        <>
          <SectionTitle>Timeline</SectionTitle>
          <Card className="p-4">
            <Timeline job={job} now={now} />
            {isApplied && (
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-4">
                {(
                  [
                    { action: "interview", label: "Interview", status: "Interview" },
                    { action: "offer", label: "Offer", status: "Offer" },
                    { action: "rejected", label: "Rejected", status: "Rejected" },
                  ] as const
                ).map((b) => {
                  const current = job.status === b.status;
                  return (
                    <Button
                      key={b.action}
                      size="bar"
                      variant={b.action === "rejected" ? "danger" : current ? "good" : "secondary"}
                      aria-pressed={current}
                      disabled={current}
                      className="disabled:opacity-100"
                      busy={busy === b.action}
                      onClick={() => act(b.action, { ok: `Marked as ${b.label.toLowerCase()}`, confirm: b.action === "rejected" ? "Mark as rejected? It moves to the archive." : undefined })}
                    >
                      {current && <Check size={16} aria-hidden />}
                      {b.label}
                    </Button>
                  );
                })}
              </div>
            )}
            {isDone && (
              <Button className="mt-4 w-full" busy={busy === "reopen"} onClick={() => act("reopen", { ok: "Reopened" })}>
                <Undo2 size={18} aria-hidden />
                Reopen
              </Button>
            )}
          </Card>
        </>
      )}

      {/* Apply kit */}
      <SectionTitle>Apply kit</SectionTitle>
      {a ? (
        <div className="grid grid-cols-2 gap-2">
          {!showActionBar && postingUrl && (
            <a href={postingUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "lg", "col-span-2")}>
              <ExternalLink size={18} aria-hidden />
              Open posting
            </a>
          )}
          {a.coverLetterUrl && (
            <a href={a.coverLetterUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "lg", "col-span-2 sm:col-span-1")}>
              <FileText size={18} aria-hidden />
              Cover letter PDF
            </a>
          )}
          {a.coverLetterText && (
            <Button size="lg" className={a.coverLetterUrl ? "col-span-2 sm:col-span-1" : "col-span-2"} onClick={() => copy(a.coverLetterText, "Cover letter")}>
              <Copy size={18} aria-hidden />
              Copy cover letter
            </Button>
          )}
          {emailText && (
            <Button size="lg" className={mailto ? "" : "col-span-2"} onClick={() => copy(emailText, "Email")}>
              <Mail size={18} aria-hidden />
              Copy email
            </Button>
          )}
          {mailto && (
            <a href={mailto} className={buttonClass("secondary", "lg")}>
              <Send size={18} aria-hidden />
              Mail app
            </a>
          )}
          {a.toEmail && (
            <p className="col-span-2 text-xs text-muted">
              To: {a.toName ? `${a.toName} · ` : ""}
              <span className="select-all">{a.toEmail}</span>
              {a.language && ` · ${a.language.toUpperCase()}`}
            </p>
          )}
        </div>
      ) : (
        <Card className="p-4">
          <p className="text-sm text-muted">No kit for this job (score below the review threshold). You can still open the posting.</p>
          {!showActionBar && postingUrl && (
            <a href={postingUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "md", "mt-3 w-full")}>
              <ExternalLink size={18} aria-hidden />
              Open posting
            </a>
          )}
        </Card>
      )}

      {/* Details */}
      <SectionTitle>Details</SectionTitle>
      <div className="space-y-2">
        {job.description && (
          <Collapsible title="Job description">
            <div className="max-h-[60vh] overflow-y-auto whitespace-pre-line text-sm leading-relaxed">{job.description}</div>
            {job.url && (
              <a href={job.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline">
                Original posting <ExternalLink size={14} aria-hidden />
              </a>
            )}
          </Collapsible>
        )}
        {a?.coverLetterText && (
          <Collapsible title="Cover letter text">
            <div className="max-h-[60vh] overflow-y-auto whitespace-pre-line text-sm leading-relaxed">{a.coverLetterText}</div>
          </Collapsible>
        )}
        <Collapsible title={job.notes ? "Notes ✎" : "Notes"} defaultOpen={!!job.notes}>
          <NotesEditor key={job.id} job={job} onSaved={res.setData} />
        </Collapsible>
      </div>

      {!isDone && (
        <div className="mt-6">
          <Button
            variant="ghost"
            className="w-full text-muted"
            busy={busy === "not_interested"}
            onClick={() =>
              act("not_interested", {
                confirm: `Not interested in "${job.title}" at ${job.company}?${isQueued ? " The queued email is cancelled too." : ""}`,
                leave: true,
                ok: "Moved to archive",
              })
            }
          >
            <Ban size={18} aria-hidden />
            Not interested
          </Button>
        </div>
      )}

      <p className="mt-4 text-center text-xs text-muted">
        <Link href="/explore" className="hover:underline">
          Explore more jobs
        </Link>
      </p>

      {/* Sticky primary actions (thumb zone) */}
      {showActionBar && (
        <div className="action-bar fixed inset-x-0 z-20 border-t border-line bg-surface/95 backdrop-blur md:left-60">
          <div className="mx-auto grid max-w-[720px] grid-cols-2 gap-2 px-4 py-3 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {postingUrl ? (
              <a href={postingUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "bar")}>
                <ExternalLink size={18} aria-hidden />
                Open posting
              </a>
            ) : (
              <span />
            )}
            {isQueued ? (
              <Button size="bar" variant="danger" busy={busy === "cancel"} onClick={cancelEmail}>
                <X size={18} aria-hidden />
                Cancel email
              </Button>
            ) : (
              <Button size="bar" variant="primary" busy={busy === "applied"} onClick={() => act("applied", { leave: true, ok: "Marked as applied ✓" })}>
                <Check size={18} aria-hidden />
                Mark as applied
              </Button>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}
