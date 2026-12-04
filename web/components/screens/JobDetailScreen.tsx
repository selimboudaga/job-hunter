"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Ban,
  Building2,
  CalendarClock,
  Check,
  ChevronLeft,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Languages,
  Mail,
  MapPin,
  MessageSquare,
  Send,
  Sparkles,
  Trophy,
  Undo2,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { countdown, formatTunis, timeAgo } from "@/lib/format";
import type { FormAnswer, JobAction, JobDetail, JobStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { copyText } from "../clipboard";
import { ErrorState, Panel, PanelHeader, ScorePill, StatusBadge } from "../common";
import { useConfirm } from "../confirm";
import { useLoad, useNow } from "../hooks";
import { useJobActions } from "../jobs/useJobActions";
import { Page, PageHeader } from "../shell/PageHeader";

const APPLIED: JobStatus[] = ["Sent", "Followed-up", "Replied", "Interview", "Offer"];
const DONE: JobStatus[] = ["Rejected", "Closed"];

function useBack() {
  const router = useRouter();
  return () => {
    if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else router.push("/review");
  };
}

function BackButton() {
  const back = useBack();
  return (
    <Button variant="ghost" size="icon" className="-ml-1.5 text-slate-600" onClick={back} aria-label="Back">
      <ChevronLeft className="size-5" />
    </Button>
  );
}

/* ---------- Skeleton ---------- */

export function JobDetailSkeleton() {
  return (
    <>
      <PageHeader title={<Skeleton className="h-5 w-48 bg-slate-200" />} leading={<BackButton />} search={false} />
      <Page>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]" aria-label="Loading">
          <div className="space-y-6">
            <Panel className="space-y-4 p-6">
              <Skeleton className="h-7 w-3/5 bg-slate-200" />
              <Skeleton className="h-4 w-1/3 bg-slate-200" />
              <Skeleton className="h-4 w-2/3 bg-slate-200" />
            </Panel>
            <Panel className="space-y-3 p-6">
              <Skeleton className="h-4 w-full bg-slate-200" />
              <Skeleton className="h-4 w-5/6 bg-slate-200" />
              <Skeleton className="h-4 w-4/6 bg-slate-200" />
            </Panel>
          </div>
          <Panel className="space-y-3 p-5">
            <Skeleton className="h-11 w-full rounded-xl bg-slate-200" />
            <Skeleton className="h-11 w-full rounded-xl bg-slate-200" />
            <Skeleton className="h-24 w-full rounded-xl bg-slate-200" />
          </Panel>
        </div>
      </Page>
    </>
  );
}

/* ---------- Pieces ---------- */

/** Long text clamped to a few lines with a "Show more" toggle. */
function LongText({ text, lines = "max-h-72" }: { text: string; lines?: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 700;
  return (
    <div>
      <div className={cn("relative text-sm leading-relaxed whitespace-pre-line text-slate-700", long && !open && `${lines} overflow-hidden`)}>
        {text}
        {long && !open && <div aria-hidden className="absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-white to-transparent" />}
      </div>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-2 text-[13px] font-medium text-blue-600 hover:text-blue-700">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function MetaItem({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] text-slate-600 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-slate-400">
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

function KitRow({
  icon,
  label,
  hint,
  onClick,
  href,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onClick?: () => void;
  href?: string;
}) {
  const cls =
    "group flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-slate-800 transition-colors hover:bg-slate-100/80 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-slate-500";
  const inner = (
    <>
      {icon}
      <span className="flex-1 font-medium">{label}</span>
      {hint && <span className="text-xs text-slate-400 group-hover:text-slate-500">{hint}</span>}
    </>
  );
  if (href) {
    const external = !href.startsWith("mailto:");
    return (
      <a href={href} className={cls} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>
        {inner}
      </a>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick}>
      {inner}
    </button>
  );
}

function NotesEditor({ job, onSaved }: { job: JobDetail; onSaved: (j: JobDetail) => void }) {
  const [text, setText] = useState(job.notes);
  const [saving, setSaving] = useState(false);
  const dirty = text !== job.notes;

  async function save() {
    setSaving(true);
    try {
      onSaved(await api.patchJob(job.id, { notes: text }));
      toast.success("Notes saved");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2.5">
      <label htmlFor="notes" className="sr-only">
        Notes
      </label>
      <Textarea
        id="notes"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder="Contact name, interview date, anything to remember…"
        className="min-h-24 resize-y rounded-xl border-slate-200 bg-white text-base shadow-none sm:text-sm"
      />
      {dirty && (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setText(job.notes)} disabled={saving}>
            Discard
          </Button>
          <Button size="sm" onClick={save} disabled={saving}>
            Save notes
          </Button>
        </div>
      )}
    </div>
  );
}

type Tone = "good" | "warn" | "bad" | "neutral";

function TimelineItem({ icon, title, when, children, tone = "neutral" }: { icon: React.ReactNode; title: string; when?: string; children?: React.ReactNode; tone?: Tone }) {
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      <span
        className={cn(
          "z-10 flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-white [&>svg]:size-3.5",
          tone === "good" && "bg-emerald-50 text-emerald-600",
          tone === "warn" && "bg-amber-50 text-amber-600",
          tone === "bad" && "bg-rose-50 text-rose-600",
          tone === "neutral" && "bg-slate-100 text-slate-500",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-sm font-medium text-slate-900">{title}</p>
        {when && <p className="text-xs text-slate-500">{when}</p>}
        {children}
      </div>
    </li>
  );
}

function Timeline({ job, now }: { job: JobDetail; now: number }) {
  const a = job.application;
  const items: React.ReactNode[] = [];
  if (a?.sentAt) {
    items.push(<TimelineItem key="sent" icon={<Send />} title={a.channel === "email" ? "Email sent" : "Applied"} when={formatTunis(a.sentAt, now)} />);
  } else if (APPLIED.includes(job.status)) {
    items.push(<TimelineItem key="sent" icon={<Send />} title="Applied" />);
  }
  if (a?.sendStatus === "DryRun") {
    items.push(<TimelineItem key="dry" icon={<Info />} title="Dry run: logged, not emailed" tone="warn" />);
  }
  if (a?.followedUpAt) {
    items.push(<TimelineItem key="fu" icon={<Mail />} title="Follow-up sent" when={formatTunis(a.followedUpAt, now)} />);
  } else if (a?.followupDueAt && !a.lastReplyAt && !DONE.includes(job.status)) {
    items.push(<TimelineItem key="fu" icon={<CalendarClock />} title="Follow-up due" when={`${formatTunis(a.followupDueAt, now)} (${timeAgo(a.followupDueAt, now)})`} />);
  }
  if (a?.lastReplyAt) {
    items.push(
      <TimelineItem key="reply" icon={<MessageSquare />} title="Reply received" when={formatTunis(a.lastReplyAt, now)} tone="good">
        {a.replySnippet && <p className="mt-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-[13px] leading-relaxed text-slate-700">{a.replySnippet}</p>}
      </TimelineItem>,
    );
  }
  if (job.status === "Interview" || job.status === "Offer") {
    items.push(<TimelineItem key="st" icon={<Trophy />} title={job.status} when={formatTunis(job.updatedAt, now)} tone="good" />);
  }
  if (job.status === "Rejected" || job.status === "Closed") {
    items.push(<TimelineItem key="st" icon={<X />} title={job.status} when={formatTunis(job.updatedAt, now)} tone={job.status === "Rejected" ? "bad" : "neutral"} />);
  }
  if (a?.error) {
    items.push(
      <TimelineItem key="err" icon={<Ban />} title="Send error" tone="bad">
        <p className="mt-1 text-[13px] text-rose-700">{a.error}</p>
      </TimelineItem>,
    );
  }
  if (!items.length) return null;
  return <ol className="relative before:absolute before:top-3 before:bottom-3 before:left-3.5 before:w-px before:bg-slate-200">{items}</ol>;
}

/* ---------- Screen ---------- */

export function JobDetailScreen({ id }: { id: string }) {
  const back = useBack();
  const confirm = useConfirm();
  const now = useNow(1000);
  const res = useLoad(() => api.job(id), id);
  const job = res.data;
  const { run, cancelEmail, busy } = useJobActions(res.setData);
  const [copied, setCopied] = useState<string | null>(null);

  if (res.error && !job) {
    return (
      <>
        <PageHeader title="Job" leading={<BackButton />} search={false} />
        <Page>
          <Panel>
            <ErrorState message={res.error} onRetry={res.reload} />
          </Panel>
        </Page>
      </>
    );
  }
  if (!job) return <JobDetailSkeleton />;

  const a = job.application;
  const postingUrl = a?.applyUrl || job.url;
  const isApplied = APPLIED.includes(job.status);
  const isDone = DONE.includes(job.status);
  const isQueued = job.status === "Queued";
  const canApply = !isApplied && !isDone && !isQueued;
  const pending = (action: string) => busy === `${job.id}:${action}`;

  async function act(action: JobAction, leave = false) {
    if (!job) return;
    if (action === "rejected") {
      const ok = await confirm({ title: "Mark as rejected?", description: "It moves to the archive. You can reopen it later.", confirmLabel: "Mark rejected", destructive: true });
      if (!ok) return;
    }
    const next = await run(job, action, leave);
    if (next && leave) back();
  }

  async function copy(text: string, what: string) {
    if (await copyText(text)) {
      toast.success(`${what} copied`);
      setCopied(what);
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 1800);
    } else toast.error("Could not copy");
  }

  const emailText = a ? `${a.subject}\n\n${a.body}`.trim() : "";
  const mailto =
    a?.toEmail && a.subject ? `mailto:${encodeURIComponent(a.toEmail)}?subject=${encodeURIComponent(a.subject)}&body=${encodeURIComponent(a.body)}` : "";
  const showActionBar = canApply || isQueued;
  const eligibility = job.workMode === "Remote" && job.remoteEligibility && job.remoteEligibility !== "Unknown" ? job.remoteEligibility : "";

  const primaryButtons = (
    <>
      {postingUrl && (
        <Button
          asChild
          size="xl"
          className="w-full border-0 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <a href={postingUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink />
            Open posting
          </a>
        </Button>
      )}
      {canApply && (
        <Button size="xl" variant="outline" className="w-full" disabled={pending("applied")} onClick={() => act("applied", true)}>
          <Check />
          Mark as applied
        </Button>
      )}
      {isQueued && (
        <Button
          size="xl"
          variant="outline"
          className="w-full text-rose-600 hover:text-rose-700"
          disabled={pending("cancel")}
          onClick={async () => {
            const next = await cancelEmail(job);
            if (next) res.setData(next);
          }}
        >
          <X />
          Cancel email
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader title={job.title} subtitle={job.company} leading={<BackButton />} search={false} />
      <Page className={cn(showActionBar && "pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-12")}>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
          {/* Header */}
          <Panel className="p-5 sm:p-6 lg:col-start-1 lg:row-start-1">
            <div className="flex items-start gap-4">
              <div className="min-w-0 flex-1">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <StatusBadge status={job.status} />
                  {job.postedAt && <span className="text-xs text-slate-500">Posted {timeAgo(job.postedAt, now)}</span>}
                </div>
                <h2 className="text-xl leading-tight font-semibold tracking-tight text-balance text-slate-900 sm:text-2xl">{job.title}</h2>
                <p className="mt-1 flex items-center gap-1.5 text-[15px] text-slate-600">
                  <Building2 className="size-4 text-slate-400" aria-hidden />
                  {job.company}
                </p>
              </div>
              <div className="flex flex-col items-center gap-1">
                <ScorePill score={job.score} size="lg" />
                <span className="text-[11px] text-slate-400">match</span>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-100 pt-4">
              {job.location && <MetaItem icon={<MapPin />}>{job.location}</MetaItem>}
              {job.workMode && <MetaItem icon={<Globe />}>{eligibility ? `${job.workMode} · ${eligibility}` : job.workMode}</MetaItem>}
              {job.seniority && <MetaItem icon={<Sparkles />}>{job.seniority}</MetaItem>}
              {job.language && <MetaItem icon={<Languages />}>{job.language.toUpperCase()}</MetaItem>}
              {job.salary && <MetaItem icon={<Wallet />}>{job.salary}</MetaItem>}
              {job.source && <MetaItem icon={<Info />}>via {job.source}</MetaItem>}
            </div>
          </Panel>

          {/* Apply panel (sticky on desktop) */}
          <aside className="space-y-5 lg:sticky lg:top-22 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {isQueued && a && (
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/80 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                  <Clock className="size-4 text-amber-600" aria-hidden />
                  Sends in <span className="tabular-nums">{countdown(a.sendAfter || job.sendAfter, now)}</span>
                </p>
                <p className="mt-1 text-[13px] text-amber-900/80">
                  {formatTunis(a.sendAfter || job.sendAfter, now)}
                  {a.toEmail && <> to {a.toName ? `${a.toName} <${a.toEmail}>` : a.toEmail}</>}
                </p>
              </div>
            )}

            <Panel className="p-2">
              {(postingUrl || canApply || isQueued) && <div className="hidden space-y-2 p-2 pb-3 md:block">{primaryButtons}</div>}
              <div className="px-3 pt-2 pb-1 md:border-t md:border-slate-100 md:pt-3">
                <h3 className="text-xs font-medium tracking-wide text-slate-500 uppercase">Apply kit</h3>
              </div>
              {a ? (
                <div className="pb-1">
                  {a.coverLetterText && (
                    <KitRow icon={copied === "Cover letter" ? <Check className="text-emerald-600!" /> : <Copy />} label="Copy cover letter" hint={a.language.toUpperCase()} onClick={() => copy(a.coverLetterText, "Cover letter")} />
                  )}
                  {emailText && <KitRow icon={copied === "Email" ? <Check className="text-emerald-600!" /> : <Mail />} label="Copy email text" hint="subject + body" onClick={() => copy(emailText, "Email")} />}
                  {a.coverLetterUrl && <KitRow icon={<FileText />} label="Cover letter PDF" hint="Drive" href={a.coverLetterUrl} />}
                  {mailto && <KitRow icon={<Send />} label="Open in mail app" href={mailto} />}
                  {a.toEmail && (
                    <p className="px-3 pt-2 pb-1 text-xs text-slate-500">
                      To {a.toName ? `${a.toName} · ` : ""}
                      <span className="select-all">{a.toEmail}</span>
                    </p>
                  )}
                </div>
              ) : (
                <p className="px-3 pt-1 pb-3 text-[13px] text-slate-500">No kit for this job (score below the review threshold). You can still open the posting.</p>
              )}
              {(isApplied || isDone) && postingUrl && (
                <div className="border-t border-slate-100 pt-1">
                  <KitRow icon={<ExternalLink />} label="Open posting" href={postingUrl} />
                </div>
              )}
            </Panel>

            {(isApplied || isDone) && (
              <Panel>
                <PanelHeader title="Timeline" />
                <div className="px-5 pb-5">
                  <Timeline job={job} now={now} />
                  {isApplied && (
                    <div className="mt-5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4">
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
                            variant="outline"
                            aria-pressed={current}
                            disabled={current || pending(b.action)}
                            className={cn(
                              "h-9 disabled:opacity-100",
                              current && "border-emerald-200 bg-emerald-50 text-emerald-700",
                              b.action === "rejected" && !current && "text-rose-600 hover:text-rose-700",
                            )}
                            onClick={() => act(b.action)}
                          >
                            {current && <Check />}
                            {b.label}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                  {isDone && (
                    <Button variant="outline" className="mt-5 h-9 w-full" disabled={pending("reopen")} onClick={() => act("reopen")}>
                      <Undo2 />
                      Reopen
                    </Button>
                  )}
                </div>
              </Panel>
            )}

            <Panel>
              <PanelHeader title="Notes" description={job.notes ? undefined : "Only you see these."} className="pb-3" />
              <div className="px-5 pb-5">
                <NotesEditor key={job.id} job={job} onSaved={res.setData} />
              </div>
            </Panel>

            {!isDone && (
              <Button
                variant="ghost"
                className="w-full text-slate-500 hover:text-rose-600"
                disabled={pending("not_interested")}
                onClick={() => act("not_interested", true)}
              >
                <Ban />
                Not interested
              </Button>
            )}
          </aside>

          {/* Details */}
          <div className="space-y-5 lg:col-start-1 lg:row-start-2 lg:space-y-6">
            {(job.scoreReasons || a?.checks) && (
              <Panel>
                <PanelHeader title="Why it matches" description="The AI's reading of the posting against your profile." />
                <div className="space-y-3 px-5 pb-5">
                  {job.scoreReasons && <p className="text-sm leading-relaxed whitespace-pre-line text-slate-700">{job.scoreReasons}</p>}
                  {a?.checks && (
                    <p className="flex gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-[13px] text-slate-600">
                      <Info className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden />
                      <span>Not auto-sent because: {a.checks}</span>
                    </p>
                  )}
                </div>
              </Panel>
            )}
            {a && a.formAnswers.length > 0 && <FormAnswersPanel answers={a.formAnswers} source={a.formSource} copied={copied} onCopy={copy} />}
            {job.description && (
              <Panel>
                <PanelHeader
                  title="Job description"
                  action={
                    job.url ? (
                      <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] font-medium text-blue-600 hover:text-blue-700">
                        Original <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    ) : undefined
                  }
                />
                <div className="px-5 pb-5">
                  <LongText text={job.description} />
                </div>
              </Panel>
            )}
            {a?.coverLetterText && (
              <Panel>
                <PanelHeader
                  title="Cover letter"
                  description={a.language === "fr" ? "French" : "English"}
                  action={
                    <Button variant="outline" size="sm" onClick={() => copy(a.coverLetterText, "Cover letter")}>
                      <Copy />
                      Copy
                    </Button>
                  }
                />
                <div className="px-5 pb-5">
                  <LongText text={a.coverLetterText} lines="max-h-56" />
                </div>
              </Panel>
            )}
          </div>
        </div>
      </Page>

      {/* Phones: sticky primary actions in the thumb zone */}
      {showActionBar && (
        <div className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white md:hidden">
          <div className="grid grid-cols-2 gap-2 px-4 py-3">{primaryButtons}</div>
        </div>
      )}
    </>
  );
}

const FORM_SOURCE_LABEL: Record<string, string> = {
  greenhouse: "Read from the Greenhouse form",
  lever: "Read from the Lever form",
  ashby: "Read from the Ashby form",
  workable: "Read from the Workable form",
  smartrecruiters: "Read from the SmartRecruiters form",
  html: "Read from the apply page",
  standard: "Usual questions (the form could not be read)",
};

/** Prepared answers, one per form field, each with its own copy button. */
function FormAnswersPanel({
  answers,
  source,
  copied,
  onCopy,
}: {
  answers: FormAnswer[];
  source: string;
  copied: string | null;
  onCopy: (text: string, what: string) => void;
}) {
  return (
    <Panel>
      <PanelHeader title="Form answers" description={FORM_SOURCE_LABEL[source] ?? "Prepared from your CV"} />
      <ul className="divide-y divide-slate-100 border-t border-slate-100">
        {answers.map((f, i) => {
          const key = `Answer ${i + 1}`;
          const isLink = f.kind === "link" && /^https?:\/\//.test(f.answer);
          return (
            <li key={key} className="flex items-start gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-slate-500">
                  {f.label}
                  {f.required && <span className="text-red-600"> *</span>}
                </p>
                {f.answer &&
                  (isLink ? (
                    <a href={f.answer} target="_blank" rel="noopener noreferrer" className="mt-0.5 block break-all text-sm text-blue-600 hover:text-blue-700">
                      {f.answer}
                    </a>
                  ) : (
                    <p className="mt-0.5 whitespace-pre-line text-sm text-slate-900">{f.answer}</p>
                  ))}
                {f.note && (
                  <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-700">
                    <Info className="mt-px size-3.5 shrink-0" aria-hidden />
                    {f.note}
                  </p>
                )}
              </div>
              {f.answer && (
                <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Copy answer: ${f.label}`} onClick={() => onCopy(f.answer, key)}>
                  {copied === key ? <Check className="text-emerald-600" /> : <Copy />}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
