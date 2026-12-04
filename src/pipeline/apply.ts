import { randomUUID } from 'node:crypto';
import type { sheets_v4 } from '@googleapis/sheets';
import type { FillOptions, FillSummary } from '../forms/fill.js';
import type { BuildLetters, Contact, DriveUploader, Lang, LetterJob, LetterOutput, LetterSlots, PdfRenderer } from '../letters/types.js';
import { fold, termMatcher } from '../lib/text.js';
import { parseDate, toTunisIso } from '../lib/time.js';
import { loadConfig } from '../sheet/config.js';
import { APPLICATIONS, JOBS, type ApplyChannel, type JobStatus } from '../sheet/schema.js';
import { SheetTable, type RowObject } from '../sheet/table.js';

/**
 * Apply step (after scoring): every New job with score >= review_threshold and no application yet gets an apply kit
 * (applications row: cleaned title, email text, cover letter text + PDF in Drive, link).
 *   channel 'email'  -> send_status Pending, job Queued: the Apps Script sender sends it after send_after.
 *   channel 'manual' -> send_status Manual,  job Review: Selim applies himself.
 *
 * NOT enforced here (done by the Apps Script sender in the next build step): the daily cap (daily_cap, 8/day) and
 * dry_run (send_status DryRun instead of sending). This step only prepares and queues.
 *
 * Form answers (src/forms): after the kits are written, manual kits without form answers (the new ones first, then
 * earlier failures) get them, up to formLimit per run. A failure never blocks a kit: its answers stay empty and are
 * retried next run. Skipped in dry runs (nothing was written).
 */

export interface ApplyOptions {
  dryRun: boolean;
  /** Max kits per run (default DEFAULT_LIMIT). */
  limit?: number;
  /** Max kits that get form answers per run (default DEFAULT_FORM_LIMIT; 0 = off). */
  formLimit?: number;
}

export interface ApplyDeps {
  buildLetters?: BuildLetters;
  pdf?: PdfRenderer;
  /** Pages in a rendered PDF (default: pdfPageCount from src/letters/pdf.ts). */
  pageCount?: (pdf: Uint8Array) => number | Promise<number>;
  uploader?: DriveUploader;
  now?: () => Date;
  random?: () => number;
  /** Form-answers pass (default: fillMissingFormAnswers from src/forms/fill.ts). */
  fillForms?: (api: sheets_v4.Sheets, spreadsheetId: string, opts: FillOptions) => Promise<FillSummary>;
}

export interface ApplyResult {
  jobId: string;
  title: string;
  company: string;
  score: number;
  url: string;
  channel: Extract<ApplyChannel, 'email' | 'manual'>;
  status: Extract<JobStatus, 'Queued' | 'Review'>;
  /** Email only: Tunis-time ISO. */
  sendAfter?: string;
  toEmail?: string;
  /** Pre-send checks that failed (also written to applications.checks). */
  checks: string[];
  /** Why the job is not auto-sent (empty for email). */
  manualReasons: string[];
  /** A cover letter PDF is ready (uploaded; in dry run: rendered). */
  pdf: boolean;
  pdfUrl?: string;
}

export interface ApplySummary {
  /** New jobs with score >= review_threshold and no application yet. */
  eligible: number;
  /** Jobs processed this run (eligible capped by the limit). */
  considered: number;
  /** Apply kits built (written, unless dry run). */
  kits: number;
  /** Kits on the email channel (job Queued). */
  queued: number;
  /** Cover letter PDFs ready. */
  pdfs: number;
  /** Eligible jobs not processed (over the limit, or the letter builder failed): retried next run. */
  skipped: number;
  warnings: string[];
  /** Best score first. */
  results: ApplyResult[];
  /** Form-answers pass (absent in dry runs or when formLimit is 0). */
  forms?: { pending: number; filled: number; failed: number; bySource: Record<string, number> };
}

export const DEFAULT_LIMIT = 40;
/** Kits that get form answers per run (one LLM call each, ~20-40 s). */
export const DEFAULT_FORM_LIMIT = 12;
const DEFAULT_TZ = 'Africa/Tunis';
/** Job statuses that mean "we already applied to this company". */
const ACTIVE_STATUSES: ReadonlySet<string> = new Set(['Queued', 'Sent', 'Replied', 'Followed-up', 'Interview', 'Offer']);
/** Application rows that never reached the company do not start the cooldown through queued_at. */
const NOT_CONTACTED: ReadonlySet<string> = new Set(['Manual', 'Cancelled', 'Failed']);
/** Consecutive PDF render failures after which PDFs are disabled for the rest of the run. */
const MAX_RENDER_FAILURES = 2;

const JOB_FIELDS = [
  'id',
  'status',
  'score',
  'title',
  'company',
  'company_key',
  'source',
  'url',
  'work_mode',
  'city',
  'location_raw',
  'description',
  'language',
  'apply_method',
  'hr_email',
  'hr_name',
  'needs_cover_letter',
  'company_timezone',
  'fit_focus',
  'proof_1_id',
  'proof_2_id',
  'greeting',
  'salutation',
  'application_id',
  'updated_at',
] as const;
type JobRow = Record<(typeof JOB_FIELDS)[number], string>;

const APP_FIELDS = ['job_id', 'company_key', 'send_status', 'queued_at', 'sent_at'] as const;
type AppRow = Record<(typeof APP_FIELDS)[number], string>;

const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/;

// ---------------------------------------------------------------- send slot (pure)

export interface SendWindow {
  cancelWindowHours: number;
  delayMinMinutes: number;
  delayMaxMinutes: number;
  /** "HH:MM" in the company's time zone. */
  businessHoursStart: string;
  businessHoursEnd: string;
  /** "Mon", "Tue"… (first 3 letters, any case). */
  businessDays: readonly string[];
}

const DAY_INDEX: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

export function isValidTimeZone(tz: string): boolean {
  if (!tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

/** Company zone if valid, else the config zone if valid, else Africa/Tunis. */
export function resolveTimeZone(companyTz: string, fallbackTz: string): string {
  if (isValidTimeZone(companyTz)) return companyTz.trim();
  if (isValidTimeZone(fallbackTz)) return fallbackTz.trim();
  return DEFAULT_TZ;
}

function zonedParts(d: Date, tz: string): { y: number; m: number; d: number; h: number; min: number; s: number } {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, min: Number(p.minute), s: Number(p.second) };
}

/** UTC offset of `tz` at instant `t` (ms, local - UTC). */
function offsetAt(t: number, tz: string): number {
  const p = zonedParts(new Date(t), tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(t / 1000) * 1000;
}

/** Wall-clock time in `tz` -> instant. DST-safe (offset re-checked at the result). */
function zonedToUtc(y: number, m: number, d: number, minutes: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const o1 = offsetAt(guess, tz);
  let t = guess - o1;
  const o2 = offsetAt(t, tz);
  if (o2 !== o1) t = guess - o2;
  return new Date(t);
}

function parseHm(s: string): number | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 24 && min < 60 && h * 60 + min <= 24 * 60 ? h * 60 + min : undefined;
}

/**
 * Earliest send time: the first moment >= now + cancel window + random delay [min, max] minutes that falls inside
 * business hours [start, end) on a business day, in time zone `tz` (invalid -> Africa/Tunis).
 * Outside hours the slot moves to the start of the next business hours (same day if before start).
 * Invalid hours fall back to 09:00-17:00, no valid business day to Mon-Fri.
 */
export function nextSendSlot(now: Date, cfg: SendWindow, tz: string, random: () => number): Date {
  const zone = isValidTimeZone(tz) ? tz.trim() : DEFAULT_TZ;
  let start = parseHm(cfg.businessHoursStart) ?? 9 * 60;
  let end = parseHm(cfg.businessHoursEnd) ?? 17 * 60;
  if (end <= start) [start, end] = [9 * 60, 17 * 60];
  const days = new Set(cfg.businessDays.map((d) => DAY_INDEX[d.trim().slice(0, 3).toLowerCase()]).filter((d): d is number => d !== undefined));
  if (days.size === 0) [1, 2, 3, 4, 5].forEach((d) => days.add(d));

  let lo = Math.max(0, cfg.delayMinMinutes);
  let hi = Math.max(0, cfg.delayMaxMinutes);
  if (hi < lo) [lo, hi] = [hi, lo];
  const r = Math.min(Math.max(random(), 0), 1);
  const delayMs = Math.round((lo + r * (hi - lo)) * 60) * 1000; // whole seconds (stored times have no ms)
  const earliest = new Date(now.getTime() + Math.max(0, cfg.cancelWindowHours) * 3_600_000 + delayMs);

  const p = zonedParts(earliest, zone);
  const localMin = p.h * 60 + p.min;
  for (let i = 0; i <= 14; i++) {
    const cal = new Date(Date.UTC(p.y, p.m - 1, p.d + i));
    if (!days.has(cal.getUTCDay())) continue;
    if (i === 0) {
      if (localMin < start) return zonedToUtc(p.y, p.m, p.d, start, zone);
      if (localMin < end) return earliest;
      continue;
    }
    return zonedToUtc(cal.getUTCFullYear(), cal.getUTCMonth() + 1, cal.getUTCDate(), start, zone);
  }
  return earliest;
}

// ---------------------------------------------------------------- helpers

/** PDF renderer that launches the real one only on the first render (no browser when there is nothing to render). */
export function lazyPdfRenderer(factory: () => PdfRenderer | Promise<PdfRenderer>): PdfRenderer {
  let inner: Promise<PdfRenderer> | undefined;
  return {
    render: async (html) => {
      inner ??= Promise.resolve().then(factory);
      return (await inner).render(html);
    },
    close: async () => {
      if (!inner) return;
      const r = await inner.catch(() => undefined);
      inner = undefined;
      await r?.close();
    },
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function companyKeyOf(row: { company_key: string; company?: string }): string {
  return (row.company_key.trim() || fold(row.company ?? '').trim()).toLowerCase();
}

function isTrue(v: string): boolean {
  return v.trim().toUpperCase() === 'TRUE';
}

/** Characters Drive / Windows dislike in a file name. */
export function pdfFileName(company: string, title: string): string {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `${clean(`Cover letter – ${company} – ${title}`).slice(0, 180)}.pdf`;
}

// ---------------------------------------------------------------- run

export async function runApply(api: sheets_v4.Sheets, spreadsheetId: string, opts: ApplyOptions, deps: ApplyDeps = {}): Promise<ApplySummary> {
  const now = (deps.now ?? (() => new Date()))();
  const random = deps.random ?? Math.random;
  const cfg = await loadConfig(api, spreadsheetId);
  const warnings: string[] = [];

  const reviewThreshold = cfg.number('review_threshold');
  const scoreThreshold = cfg.number('score_threshold');
  const cityMatch = termMatcher(cfg.list('auto_send_cities'));
  const cities = cfg.list('auto_send_cities');
  const cooldownDays = cfg.number('company_cooldown_days');
  const configTz = cfg.string('timezone');
  const window: SendWindow = {
    cancelWindowHours: cfg.number('cancel_window_hours'),
    delayMinMinutes: cfg.number('send_delay_min_minutes'),
    delayMaxMinutes: cfg.number('send_delay_max_minutes'),
    businessHoursStart: cfg.string('business_hours_start'),
    businessHoursEnd: cfg.string('business_hours_end'),
    businessDays: cfg.list('business_days'),
  };
  const contact: Contact = { phone: cfg.string('contact_phone'), email: cfg.string('contact_email'), linkedinUrl: cfg.string('linkedin_url') };
  warnings.push(...cfg.warnings);

  const jobsTable = new SheetTable(api, spreadsheetId, JOBS);
  const appsTable = new SheetTable(api, spreadsheetId, APPLICATIONS);
  const [jobs, apps] = await Promise.all([jobsTable.readColumns(JOB_FIELDS), appsTable.readColumns(APP_FIELDS)]);

  // ---- selection
  const applied = new Set(apps.map((a) => a.job_id.trim()).filter(Boolean));
  const scoreOf = (j: JobRow) => (j.score.trim() === '' ? NaN : Number(j.score));
  const eligible = jobs
    .filter((j) => j.status.trim() === 'New' && scoreOf(j) >= reviewThreshold && !applied.has(j.id.trim()) && !j.application_id.trim())
    .sort((a, b) => scoreOf(b) - scoreOf(a));
  const limit = Math.max(0, opts.limit ?? DEFAULT_LIMIT);
  const selected = eligible.slice(0, limit);

  const summary: ApplySummary = {
    eligible: eligible.length,
    considered: selected.length,
    kits: 0,
    queued: 0,
    pdfs: 0,
    skipped: eligible.length - selected.length,
    warnings,
    results: [],
  };
  const withForms = async (): Promise<ApplySummary> => {
    const formLimit = opts.formLimit ?? DEFAULT_FORM_LIMIT;
    if (opts.dryRun || formLimit <= 0) return summary;
    try {
      const fill = deps.fillForms ?? (await import('../forms/fill.js')).fillMissingFormAnswers;
      const res = await fill(api, spreadsheetId, { dryRun: false, limit: formLimit });
      summary.forms = { pending: res.pending, filled: res.filled, failed: res.failed, bySource: res.bySource };
      for (const it of res.items) {
        if (it.error) warnings.push(`form answers not prepared for "${it.title}" (${it.company}): ${it.error}; retried next run`);
      }
      warnings.push(...res.warnings.map((w) => `form answers: ${w}`));
    } catch (err) {
      warnings.push(`form answers step failed (${errorMessage(err)}); retried next run`);
    }
    return summary;
  };
  if (selected.length === 0) return withForms();

  // ---- cooldown data: last contact per company
  const windowStart = now.getTime() - cooldownDays * 86_400_000;
  const recent = (iso: string): boolean => {
    const t = parseDate(iso)?.getTime();
    return t === undefined || t >= windowStart; // unreadable date: assume recent (safe side: no auto-send)
  };
  const cooldownByApp = new Map<string, string>(); // company key -> reason
  for (const a of apps) {
    const key = companyKeyOf(a);
    if (!key || cooldownByApp.has(key)) continue;
    if (a.sent_at.trim() && recent(a.sent_at)) cooldownByApp.set(key, `application sent ${a.sent_at.trim()}`);
    else if (a.queued_at.trim() && !NOT_CONTACTED.has(a.send_status.trim()) && recent(a.queued_at)) {
      cooldownByApp.set(key, `application ${a.send_status.trim() || 'queued'} ${a.queued_at.trim()}`);
    }
  }
  const cooldownByJob = new Map<string, string>();
  for (const j of jobs) {
    const key = companyKeyOf(j);
    if (!key || cooldownByJob.has(key) || !ACTIVE_STATUSES.has(j.status.trim())) continue;
    if (recent(j.updated_at)) cooldownByJob.set(key, `job "${j.title.trim()}" is ${j.status.trim()}${j.updated_at.trim() ? ` (updated ${j.updated_at.trim()})` : ''}`);
  }
  const emailedThisRun = new Set<string>();

  // ---- deps (loaded only when there is work)
  const build: BuildLetters = deps.buildLetters ?? (await import('../letters/build.js')).buildLetters;
  const ownPdf = !deps.pdf;
  const pdf: PdfRenderer = deps.pdf ?? lazyPdfRenderer(async () => (await import('../letters/pdf.js')).createPdfRenderer());
  let pageCount = deps.pageCount;
  let uploader = deps.uploader;
  if (!uploader) {
    try {
      uploader = await (await import('../drive/upload.js')).createDriveUploader();
    } catch (err) {
      warnings.push(`Drive uploader not loaded (${errorMessage(err)}): kits are built without a PDF link`);
    }
  }
  const canUpload = !!uploader && uploader.available();
  if (uploader && !canUpload && !opts.dryRun) warnings.push('Drive uploader not configured (APPS_SCRIPT_URL / APPS_SCRIPT_TOKEN): kits are built without a PDF');

  const appRows: RowObject[] = [];
  const jobUpdates = new Map<string, RowObject>();
  const queuedAt = toTunisIso(now);
  let renderFailures = 0;
  let pdfDisabled = false;

  try {
    for (const job of selected) {
      const score = scoreOf(job);
      const lang: Lang = job.language.trim() === 'fr' ? 'fr' : 'en';
      const key = companyKeyOf(job);
      const needsCl = isTrue(job.needs_cover_letter);
      const letterJob: LetterJob = {
        id: job.id,
        title: job.title,
        company: job.company,
        source: job.source,
        work_mode: job.work_mode,
        city: job.city,
        location_raw: job.location_raw,
        description: job.description,
        language: lang,
      };
      const slots: LetterSlots = {
        fit_focus: job.fit_focus,
        proof_1_id: job.proof_1_id,
        proof_2_id: job.proof_2_id,
        greeting: job.greeting,
        salutation: job.salutation,
      };

      // b. rules that do not need the letters
      const reasons: string[] = [];
      const method = job.apply_method.trim();
      const hrEmail = job.hr_email.trim();
      if (method !== 'email') reasons.push(`apply method is ${method || 'unknown'}, not email`);
      if (!hrEmail) reasons.push('no hr_email in the posting');
      else if (!EMAIL_RE.test(hrEmail)) reasons.push(`hr_email "${hrEmail}" is not a valid address`);
      if (!(score >= scoreThreshold)) reasons.push(`score ${score} < score_threshold ${scoreThreshold}`);
      if (job.work_mode.trim() !== 'Remote' && !cityMatch(`${job.city} ${job.location_raw}`)) {
        const where = job.city.trim() || job.location_raw.trim() || 'unknown place';
        reasons.push(`${job.work_mode.trim() || 'on-site'} in ${where}: auto-send only for remote or ${cities.join(' / ') || 'no city'}`);
      }
      if (key) {
        const why = emailedThisRun.has(key) ? 'another email to this company queued in this run' : (cooldownByApp.get(key) ?? cooldownByJob.get(key));
        if (why) reasons.push(`company cooldown (${cooldownDays} days): ${why}`);
      }

      // c. letters
      let email = reasons.length === 0;
      const buildFor = (attach: boolean): LetterOutput => build({ job: letterJob, slots, contact, attachCoverLetter: attach, date: now });
      let letters: LetterOutput;
      try {
        letters = buildFor(email && needsCl);
      } catch (err) {
        warnings.push(`letters not built for "${job.title}" (${job.company}): ${errorMessage(err)}; left New`);
        summary.skipped++;
        continue;
      }
      const checks = [...letters.checks.failures];
      if (email && !letters.checks.ok) {
        reasons.push(...letters.checks.failures.map((f) => `check failed: ${f}`));
        if (letters.checks.failures.length === 0) reasons.push('check failed');
        email = false;
        if (needsCl) letters = buildFor(false);
      }

      // d. PDF (manual: always; email: only when attached)
      let pdfReady = false;
      let fileId = '';
      let pdfUrl: string | undefined;
      if ((!email || needsCl) && !pdfDisabled) {
        try {
          const bytes = await pdf.render(letters.coverLetterHtml);
          renderFailures = 0;
          pageCount ??= (await import('../letters/pdf.js')).pdfPageCount;
          const pages = await pageCount(bytes);
          if (pages !== 1) warnings.push(`cover letter for "${letters.jobTitle}" (${job.company}) has ${pages} pages, expected 1: no PDF`);
          else if (opts.dryRun) pdfReady = true;
          else if (canUpload) {
            try {
              const up = await uploader!.upload(pdfFileName(job.company, letters.jobTitle), bytes);
              fileId = up.fileId;
              pdfUrl = up.url;
              pdfReady = true;
            } catch (err) {
              warnings.push(`PDF upload failed for "${letters.jobTitle}" (${job.company}): ${errorMessage(err)}`);
            }
          }
        } catch (err) {
          renderFailures++;
          warnings.push(`PDF render failed for "${letters.jobTitle}" (${job.company}): ${errorMessage(err)}`);
          // BrowserLaunchError (src/letters/pdf.ts): Chrome cannot start, no point retrying for every job
          if (renderFailures >= MAX_RENDER_FAILURES || (err instanceof Error && err.name === 'BrowserLaunchError')) {
            pdfDisabled = true;
            warnings.push(`PDF rendering disabled for the rest of the run (${renderFailures} failure(s) in a row)`);
          }
        }
      }
      if (email && needsCl && !pdfReady) {
        const failure = 'cover letter PDF requested by the posting but not available';
        reasons.push(failure);
        checks.push(failure);
        email = false;
        letters = buildFor(false);
      }

      // f. send slot
      let sendAfter: string | undefined;
      if (email) {
        emailedThisRun.add(key);
        sendAfter = toTunisIso(nextSendSlot(now, window, resolveTimeZone(job.company_timezone, configTz), random));
      }

      const appId = randomUUID();
      const channel = email ? 'email' : 'manual';
      const status = email ? 'Queued' : 'Review';
      appRows.push({
        id: appId,
        job_id: job.id,
        company: job.company,
        company_key: job.company_key,
        job_title: letters.jobTitle,
        to_email: email ? hrEmail : '',
        to_name: job.hr_name.trim(),
        language: lang,
        cv_variant: lang,
        subject: letters.emailSubject,
        body: letters.emailBody,
        cover_letter_file_id: fileId,
        send_status: email ? 'Pending' : 'Manual',
        queued_at: queuedAt,
        send_after: sendAfter ?? '',
        channel,
        apply_url: job.url,
        cover_letter_text: letters.coverLetterText,
        checks: checks.join('; '),
      });
      jobUpdates.set(job.id, { status, application_id: appId, updated_at: queuedAt });

      summary.kits++;
      if (email) summary.queued++;
      if (pdfReady) summary.pdfs++;
      summary.results.push({
        jobId: job.id,
        title: letters.jobTitle,
        company: job.company,
        score,
        url: job.url,
        channel,
        status,
        ...(sendAfter ? { sendAfter, toEmail: hrEmail } : {}),
        checks,
        manualReasons: email ? [] : reasons,
        pdf: pdfReady,
        ...(pdfUrl ? { pdfUrl } : {}),
      });
    }
  } finally {
    if (ownPdf) await pdf.close().catch((err: unknown) => warnings.push(`PDF renderer close failed: ${errorMessage(err)}`));
  }

  // e. write: one append, then one update
  if (!opts.dryRun && appRows.length) {
    await appsTable.append(appRows);
    const { missing } = await jobsTable.updateById(jobUpdates);
    for (const id of missing) warnings.push(`job ${id} disappeared from the Sheet before its status was updated (application row written)`);
  }
  return withForms();
}
