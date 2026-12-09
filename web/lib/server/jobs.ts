/**
 * API logic over the Sheet (jobs + applications + config + source_health). Pure: takes a SheetStore, so it is
 * tested against an in-memory fake (jobs.test.ts). Contract: ../types.ts.
 *
 * Concurrency: the pipeline (GitHub Actions) and Apps Script write the same rows. Every mutation re-reads the rows
 * right before writing, re-checks the current status there (a stale UI never overwrites a newer state) and writes
 * only the cells it changes, in one values.batchUpdate.
 */
import { APPLY_CHANNELS, JOB_STATUSES, SEND_STATUSES, WORK_MODES } from '../../../src/sheet/schema';
import { nowTunisIso, parseDate } from '../../../src/lib/time';
import type {
  ApplicationDetail,
  Channel,
  JobAction,
  JobCard,
  JobDetail,
  JobPatch,
  JobStatus,
  JobsView,
  SendStatus,
  SourceHealthItem,
  Stats,
  WorkMode,
  FormAnswer,
} from '../types';
import { HttpError } from './http';
import type { ReadResult, Rec, RowUpdate, SheetStore } from './sheetCore';

// ---------------------------------------------------------------- columns read

const JOB_CARD_COLS = [
  'updated_at', 'status', 'source', 'title', 'company', 'location_raw', 'city', 'work_mode', 'score', 'posted_at',
  'salary', 'application_id', 'remote_eligibility',
] as const;
const JOB_DETAIL_COLS = [
  ...JOB_CARD_COLS, 'url', 'score_reasons', 'seniority', 'role_category', 'language',
  'apply_method', 'hr_email', 'hr_name', 'recommended_channel', 'notes', 'filter_reason',
] as const;
const JOB_LONG_COLS = ['description'] as const; // read for one row only
const APP_CARD_COLS = [
  'job_id', 'job_title', 'channel', 'send_status', 'cover_letter_file_id', 'send_after', 'last_reply_at', 'queued_at',
] as const;
const APP_DETAIL_COLS = [
  ...APP_CARD_COLS, 'to_email', 'to_name', 'language', 'subject', 'apply_url', 'sent_at', 'followup_due_at',
  'followed_up_at', 'reply_snippet', 'checks', 'error', 'form_source',
] as const;
const APP_LONG_COLS = ['body', 'cover_letter_text', 'form_answers'] as const; // read for one row only
const FORM_KINDS: readonly FormAnswer['kind'][] = ['text', 'long', 'choice', 'number', 'date', 'link', 'file'];

/** applications.form_answers (JSON array written by src/forms); anything malformed is dropped, never thrown. */
export function parseFormAnswers(raw: string | undefined): FormAnswer[] {
  if (!raw?.trim()) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data.flatMap((d): FormAnswer[] => {
    if (!d || typeof d !== 'object') return [];
    const o = d as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const label = str(o.label).trim();
    if (!label) return [];
    const kind = FORM_KINDS.includes(o.kind as FormAnswer['kind']) ? (o.kind as FormAnswer['kind']) : 'text';
    return [{ label, answer: str(o.answer), kind, required: o.required === true, note: str(o.note) }];
  });
}

export const NOTES_MAX = 2000;
export const VIEWS: readonly JobsView[] = ['review', 'queued', 'applied', 'archive', 'explore'];
export const ACTIONS: readonly JobAction[] = ['applied', 'not_interested', 'interview', 'offer', 'rejected', 'reopen'];

const VIEW_STATUSES: Record<JobsView, readonly JobStatus[]> = {
  review: ['Review'],
  queued: ['Queued'],
  applied: ['Sent', 'Followed-up', 'Replied', 'Interview', 'Offer'],
  archive: ['Rejected', 'Closed'],
  explore: ['New'],
};

const PRE_APPLY: readonly JobStatus[] = ['New', 'Review', 'Queued'];
const IN_PROCESS: readonly JobStatus[] = ['Sent', 'Followed-up', 'Replied', 'Interview'];

const TRANSITIONS: Record<JobAction, { from: readonly JobStatus[]; to: (hasKit: boolean) => JobStatus; label: string }> = {
  applied: { from: PRE_APPLY, to: () => 'Sent', label: 'mark as applied' },
  not_interested: { from: PRE_APPLY, to: () => 'Closed', label: 'mark as not interested' },
  interview: { from: IN_PROCESS, to: () => 'Interview', label: 'mark as interview' },
  offer: { from: IN_PROCESS, to: () => 'Offer', label: 'mark as offer' },
  rejected: { from: IN_PROCESS, to: () => 'Rejected', label: 'mark as rejected' },
  reopen: { from: ['Closed', 'Rejected'], to: (hasKit) => (hasKit ? 'Review' : 'New'), label: 'reopen' },
};

// ---------------------------------------------------------------- helpers

export const s = (r: Rec | undefined, k: string) => (r?.[k] ?? '').trim();
const oneOf = <T extends string>(v: string, list: readonly string[]): T | '' => (list.includes(v) ? (v as T) : '');

export function time(v: string): number {
  return parseDate(v)?.getTime() ?? Number.NaN;
}

/** Descending (newest / highest first), empty / invalid values last. */
function desc(a: number, b: number): number {
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  return b - a;
}

/** Ascending (soonest first), empty / invalid values last. */
function asc(a: number, b: number): number {
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  return a - b;
}

export function scoreOf(job: Rec): number | null {
  const v = s(job, 'score');
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fold(v: string): string {
  return v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export interface AppIndex {
  byId: Map<string, Rec>;
  byJob: Map<string, Rec>; // latest application (queued_at) per job
}

/** Needs applications.job_id + queued_at. */
export function indexApps(apps: readonly Rec[]): AppIndex {
  const byId = new Map<string, Rec>();
  const byJob = new Map<string, Rec>();
  for (const a of apps) {
    byId.set(a.id!, a);
    const jobId = s(a, 'job_id');
    if (!jobId) continue;
    const prev = byJob.get(jobId);
    if (!prev || !(time(s(prev, 'queued_at')) >= time(s(a, 'queued_at')))) byJob.set(jobId, a);
  }
  return { byId, byJob };
}

/** jobs.application_id first, else the latest application whose job_id is this job. */
export function findApp(job: Rec, idx: AppIndex): Rec | undefined {
  const appId = s(job, 'application_id');
  return (appId ? idx.byId.get(appId) : undefined) ?? idx.byJob.get(job.id!);
}

export function statusOf(job: Rec): JobStatus | '' {
  return oneOf<JobStatus>(s(job, 'status'), JOB_STATUSES);
}

/**
 * A location that is a list of 4+ places (comma/semicolon separated, e.g. every country a remote job accepts) is
 * shortened for the cards: 'Worldwide' when the job's remote eligibility is Worldwide, else 'A, B +N more'.
 */
export function shortLocation(location: string, remoteEligibility: string): string {
  const parts = location.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 4) return location;
  // 20+ places is a "whole world" list (e.g. Pavago: 201 countries) even when the AI tagged it Unknown
  if (remoteEligibility.trim() === 'Worldwide' || parts.length >= 20) return 'Worldwide';
  return `${parts[0]}, ${parts[1]} +${parts.length - 2} more`;
}

function toCard(job: Rec, app: Rec | undefined): JobCard {
  const status = statusOf(job) as JobStatus;
  return {
    id: job.id!,
    title: s(app, 'job_title') || s(job, 'title'),
    company: s(job, 'company'),
    location: shortLocation(s(job, 'city') || s(job, 'location_raw'), s(job, 'remote_eligibility')),
    workMode: oneOf<WorkMode>(s(job, 'work_mode'), WORK_MODES) as WorkMode,
    score: scoreOf(job),
    status,
    source: s(job, 'source'),
    postedAt: s(job, 'posted_at'),
    updatedAt: s(job, 'updated_at'),
    salary: s(job, 'salary'),
    hasKit: Boolean(app),
    hasPdf: Boolean(s(app, 'cover_letter_file_id')),
    channel: oneOf<Channel>(s(app, 'channel'), APPLY_CHANNELS),
    sendAfter: status === 'Queued' ? s(app, 'send_after') : '',
    lastReplyAt: s(app, 'last_reply_at'),
  };
}

function toApplication(app: Rec, long: Rec | null): ApplicationDetail {
  const fileId = s(app, 'cover_letter_file_id');
  return {
    id: app.id!,
    channel: oneOf<Channel>(s(app, 'channel'), APPLY_CHANNELS),
    sendStatus: oneOf<SendStatus>(s(app, 'send_status'), SEND_STATUSES) as SendStatus,
    jobTitle: s(app, 'job_title'),
    toEmail: s(app, 'to_email'),
    toName: s(app, 'to_name'),
    language: s(app, 'language') === 'fr' ? 'fr' : 'en',
    subject: s(app, 'subject'),
    body: long?.body ?? '',
    coverLetterText: long?.cover_letter_text ?? '',
    formAnswers: parseFormAnswers(long?.form_answers),
    formSource: s(app, 'form_source'),
    coverLetterUrl: fileId ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view` : '',
    applyUrl: s(app, 'apply_url'),
    queuedAt: s(app, 'queued_at'),
    sendAfter: s(app, 'send_after'),
    sentAt: s(app, 'sent_at'),
    followupDueAt: s(app, 'followup_due_at'),
    followedUpAt: s(app, 'followed_up_at'),
    lastReplyAt: s(app, 'last_reply_at'),
    replySnippet: app.reply_snippet ?? '',
    checks: app.checks ?? '',
    error: app.error ?? '',
  };
}

// ---------------------------------------------------------------- GET /api/jobs

export interface ListParams {
  view: JobsView;
  q?: string;
  minScore?: number;
  limit?: number;
}

/**
 * Most cards one list returns. Lists show every matching job by default (the sidebar counts are totals; a silent
 * cap of 100 hid 163 Explore jobs on 2026-12-09); ?limit= asks for fewer (Dashboard picks = 5).
 */
const MAX_LIST = 2000;

/** Parses ?view=&q=&minScore=&limit= (400 on invalid values). */
export function parseListParams(sp: URLSearchParams): ListParams {
  const view = (sp.get('view') ?? 'review') as JobsView;
  if (!VIEWS.includes(view)) throw new HttpError(400, `view must be one of ${VIEWS.join(', ')}.`);
  const q = (sp.get('q') ?? '').trim().slice(0, 200);
  const minRaw = sp.get('minScore');
  let minScore: number | undefined;
  if (minRaw !== null && minRaw.trim() !== '') {
    minScore = Number(minRaw);
    if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) throw new HttpError(400, 'minScore must be 0-100.');
  }
  const limitRaw = sp.get('limit');
  let limit = MAX_LIST;
  if (limitRaw !== null && limitRaw.trim() !== '') {
    limit = Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1) throw new HttpError(400, 'limit must be a positive integer.');
    limit = Math.min(limit, MAX_LIST);
  }
  return { view, q: q || undefined, minScore, limit };
}

export async function listJobs(store: SheetStore, p: ListParams): Promise<JobCard[]> {
  const read = await store.read({ jobs: JOB_CARD_COLS, applications: APP_CARD_COLS });
  const idx = indexApps(read.applications!.rows);
  const statuses = VIEW_STATUSES[p.view];
  const q = p.q ? fold(p.q) : '';
  const minScore = p.view === 'explore' ? (p.minScore ?? 0) : p.minScore;

  const cards = read.jobs!.rows
    .filter((j) => statuses.includes(statusOf(j) as JobStatus)) // never Filtered: no view lists it
    .filter((j) => p.view !== 'explore' || scoreOf(j) !== null)
    .filter((j) => minScore === undefined || (scoreOf(j) ?? -1) >= minScore)
    .map((j) => toCard(j, findApp(j, idx)))
    .filter((c) => !q || fold(c.title).includes(q) || fold(c.company).includes(q));

  const byScore = (a: JobCard, b: JobCard) => desc(a.score ?? Number.NaN, b.score ?? Number.NaN) || desc(time(a.updatedAt), time(b.updatedAt));
  const byUpdated = (a: JobCard, b: JobCard) => desc(time(a.updatedAt), time(b.updatedAt));
  const bySendAfter = (a: JobCard, b: JobCard) => asc(time(a.sendAfter), time(b.sendAfter)) || byScore(a, b);
  cards.sort(p.view === 'review' || p.view === 'explore' ? byScore : p.view === 'queued' ? bySendAfter : byUpdated);
  return cards.slice(0, p.limit ?? MAX_LIST);
}

// ---------------------------------------------------------------- GET /api/jobs/:id

export async function getJobDetail(store: SheetStore, id: string, attempt = 0): Promise<JobDetail> {
  const read = await store.read({ jobs: JOB_DETAIL_COLS, applications: APP_DETAIL_COLS });
  const job = read.jobs!.rows.find((j) => j.id === id);
  if (!job || !statusOf(job)) throw new HttpError(404, 'Job not found.');
  const app = findApp(job, indexApps(read.applications!.rows));
  const [jobLong, appLong] = await Promise.all([
    store.readRow(read.jobs!, id, JOB_LONG_COLS),
    app ? store.readRow(read.applications!, app.id!, APP_LONG_COLS) : Promise.resolve(null),
  ]);
  // a row moved between the two reads (rows deleted/sorted meanwhile): read again once
  if ((!jobLong || (app && !appLong)) && attempt === 0) return getJobDetail(store, id, 1);
  return {
    ...toCard(job, app),
    url: s(job, 'url'),
    description: jobLong?.description ?? '',
    scoreReasons: job.score_reasons ?? '',
    remoteEligibility: s(job, 'remote_eligibility'),
    seniority: s(job, 'seniority'),
    roleCategory: s(job, 'role_category'),
    language: s(job, 'language'),
    applyMethod: s(job, 'apply_method'),
    hrEmail: s(job, 'hr_email'),
    hrName: s(job, 'hr_name'),
    recommendedChannel: s(job, 'recommended_channel'),
    notes: job.notes ?? '',
    filterReason: s(job, 'filter_reason'),
    application: app ? toApplication(app, appLong) : null,
  };
}

// ---------------------------------------------------------------- mutations

/** Fresh read of what a state transition needs (also the optimistic check). */
async function readForUpdate(store: SheetStore, id: string) {
  const read = await store.read({
    jobs: ['status', 'application_id'],
    applications: ['job_id', 'send_status', 'queued_at'],
  });
  const job = read.jobs!.rows.find((j) => j.id === id);
  if (!job || !statusOf(job)) throw new HttpError(404, 'Job not found.');
  const app = findApp(job, indexApps(read.applications!.rows));
  return { read, job, app, status: statusOf(job) as JobStatus };
}

export function parsePatch(body: Record<string, unknown>): JobPatch {
  const patch: JobPatch = {};
  if (body.action !== undefined && body.action !== null) {
    if (typeof body.action !== 'string' || !ACTIONS.includes(body.action as JobAction)) {
      throw new HttpError(400, `action must be one of ${ACTIONS.join(', ')}.`);
    }
    patch.action = body.action as JobAction;
  }
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== 'string') throw new HttpError(400, 'notes must be a string.');
    if (body.notes.length > NOTES_MAX) throw new HttpError(400, `notes is too long (max ${NOTES_MAX} characters).`);
    patch.notes = body.notes;
  }
  if (!patch.action && patch.notes === undefined) throw new HttpError(400, 'Nothing to do: send an action and/or notes.');
  return patch;
}

export async function patchJob(store: SheetStore, id: string, patch: JobPatch, now = nowTunisIso()): Promise<JobDetail> {
  const { read, job, app, status } = await readForUpdate(store, id);
  const jobCells: Record<string, string> = { updated_at: now };
  const updates: RowUpdate[] = [];

  if (patch.notes !== undefined) jobCells.notes = patch.notes;
  if (patch.action) {
    const t = TRANSITIONS[patch.action];
    if (!t.from.includes(status)) {
      throw new HttpError(409, `Cannot ${t.label}: the job is now "${status}" (allowed from ${t.from.join(', ')}). Refresh.`);
    }
    jobCells.status = t.to(Boolean(app));
    const sendStatus = s(app, 'send_status');
    if (app && patch.action === 'applied' && sendStatus !== 'Sent') {
      // stops the Apps Script sender (it only sends Pending rows) and records the application date
      updates.push({ tab: 'applications', id: app.id!, cells: { send_status: 'Sent', sent_at: now } });
    }
    if (app && patch.action === 'not_interested' && sendStatus !== 'Sent' && sendStatus !== 'Cancelled') {
      const cells: Record<string, string> = { send_status: 'Cancelled' };
      if (sendStatus === 'Pending') cells.error = 'not interested (Selim)';
      updates.push({ tab: 'applications', id: app.id!, cells });
    }
  }
  updates.push({ tab: 'jobs', id: job.id!, cells: jobCells });
  await store.write(read, updates);
  return getJobDetail(store, id);
}

/** POST /api/jobs/:id/cancel: stop a queued email (job Queued + application Pending only). */
export async function cancelJob(store: SheetStore, id: string, now = nowTunisIso()): Promise<JobDetail> {
  const { read, job, app, status } = await readForUpdate(store, id);
  if (status !== 'Queued') throw new HttpError(409, `Nothing to cancel: the job is "${status}", not Queued. Refresh.`);
  const sendStatus = s(app, 'send_status');
  if (!app || sendStatus !== 'Pending') {
    throw new HttpError(409, `Nothing to cancel: the email is ${app ? `"${sendStatus || 'empty'}"` : 'missing'}, not Pending. Refresh.`);
  }
  await store.write(read, [
    { tab: 'applications', id: app.id!, cells: { send_status: 'Cancelled', error: 'cancelled by Selim' } },
    { tab: 'jobs', id: job.id!, cells: { status: 'Review', updated_at: now } },
  ]);
  return getJobDetail(store, id);
}

// ---------------------------------------------------------------- stats & config

function configBool(read: ReadResult, key: string, fallback: boolean): boolean {
  const v = s(read.config!.rows.find((r) => r.key === key), 'value').toUpperCase();
  return v === 'TRUE' ? true : v === 'FALSE' ? false : fallback;
}

export async function getStats(store: SheetStore, nowMs = Date.now()): Promise<Stats> {
  const read = await store.read({
    jobs: ['status', 'score'],
    applications: ['queued_at', 'channel', 'send_status'],
    config: ['value'],
    source_health: ['run_id', 'run_at', 'source', 'fetched', 'new_after_dedupe', 'passed_filter', 'error', 'alert'],
  });
  const count = (...st: JobStatus[]) => read.jobs!.rows.filter((j) => st.includes(statusOf(j) as JobStatus)).length;
  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const newToday = read.applications!.rows.filter((a) => {
    const t = time(s(a, 'queued_at'));
    return t >= dayAgo && t <= nowMs + 60_000;
  }).length;

  // last run = the row with the latest run_at; its run_id groups the sources of that run
  let last: Rec | undefined;
  for (const r of read.source_health!.rows) {
    const t = time(s(r, 'run_at'));
    if (!Number.isNaN(t) && (!last || t > time(s(last, 'run_at')))) last = r;
  }
  const num = (v: string) => (Number.isFinite(Number(v)) && v !== '' ? Number(v) : 0);
  const sources: SourceHealthItem[] = last
    ? read.source_health!.rows
        .filter((r) => (s(last, 'run_id') ? s(r, 'run_id') === s(last, 'run_id') : s(r, 'run_at') === s(last, 'run_at')))
        .map((r) => ({
          source: s(r, 'source'),
          fetched: num(s(r, 'fetched')),
          newAfterDedupe: num(s(r, 'new_after_dedupe')),
          passedFilter: num(s(r, 'passed_filter')),
          error: r.error ?? '',
          alert: s(r, 'alert').toUpperCase() === 'TRUE',
        }))
    : [];

  return {
    counts: {
      review: count('Review'),
      queued: count('Queued'),
      applied: count('Sent', 'Followed-up'),
      replied: count('Replied'),
      interview: count('Interview'),
      offer: count('Offer'),
      newToday,
      approval: read.applications!.rows.filter((a) => s(a, 'channel') === 'spontaneous' && s(a, 'send_status') === 'Approval').length,
      // same rules as the Applied and Explore lists (VIEW_STATUSES, explore = New with a score)
      appliedAll: count(...VIEW_STATUSES.applied),
      explore: read.jobs!.rows.filter((j) => VIEW_STATUSES.explore.includes(statusOf(j) as JobStatus) && scoreOf(j) !== null).length,
    },
    dryRun: configBool(read, 'dry_run', true), // unreadable value: safe side (same as Apps Script)
    lastRunAt: last ? s(last, 'run_at') : '',
    sources,
  };
}

/** PATCH /api/config { dryRun }: writes config dry_run = "TRUE" / "FALSE" (row found by key). */
export async function setDryRun(store: SheetStore, dryRun: boolean): Promise<Stats> {
  const read = await store.read({ config: ['value'] });
  if (!read.config!.rowOf.has('dry_run')) throw new HttpError(500, 'config tab has no dry_run row (run npm run setup:sheet).');
  await store.write(read, [{ tab: 'config', id: 'dry_run', cells: { value: dryRun ? 'TRUE' : 'FALSE' } }]);
  return getStats(store);
}
