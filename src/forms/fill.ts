/**
 * Fills applications.form_answers / form_source for apply kits that have none yet (channel manual, send_status
 * Manual = Selim still has to apply). Used by the apply step (new kits + retries of earlier failures) and by
 * scripts/form-answers.ts (backfill). Writes only those two cells, rows addressed by id.
 */
import type { sheets_v4 } from '@googleapis/sheets';
import type { AppConfig } from '../sheet/config.js';
import { loadConfig } from '../sheet/config.js';
import { APPLICATIONS, JOBS } from '../sheet/schema.js';
import { SheetTable, type RowObject } from '../sheet/table.js';
import { LLMUnavailableError } from '../llm/types.js';
import { writeAnswers, type CompleteFn } from './answers.js';
import { cvLinks } from './cv.js';
import { createFetcher, type FormFetcher } from './fetch.js';
import { readForm } from './read.js';
import type { FormContact, FormJob, FormResult, FormSpec, Lang } from './types.js';
import type { CompleteJsonOptions } from '../llm/types.js';

export interface FormDeps {
  fetcher?: FormFetcher;
  complete?: CompleteFn;
  /** Replaces readForm + writeAnswers (tests). */
  prepare?: (job: FormJob) => Promise<FormResult>;
  log?: (msg: string) => void;
}

export interface FillOptions {
  dryRun: boolean;
  /** Max kits processed (default 12). */
  limit?: number;
  /** Only these applications ids (also when they already have answers). */
  ids?: readonly string[];
  /** Redo kits that already have answers (with ids, or all Manual kits). */
  force?: boolean;
}

export interface FillItem {
  appId: string;
  jobId: string;
  title: string;
  company: string;
  source?: FormSpec['source'];
  answers?: FormResult['answers'];
  error?: string;
}

export interface FillSummary {
  /** Kits needing answers. */
  pending: number;
  filled: number;
  failed: number;
  items: FillItem[];
  bySource: Record<string, number>;
  warnings: string[];
}

export const DEFAULT_FORM_LIMIT = 12;

const APP_FIELDS = ['id', 'job_id', 'channel', 'send_status', 'job_title', 'company', 'language', 'apply_url', 'queued_at', 'form_answers', 'form_source'] as const;
const JOB_FIELDS = ['id', 'title', 'company', 'source', 'url', 'work_mode', 'city', 'location_raw', 'remote_eligibility', 'description', 'language'] as const;

/** "linkedin.com/in/x" -> "https://www.linkedin.com/in/x/" style full URL. */
export function fullUrl(u: string): string {
  const t = u.trim();
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t.startsWith('linkedin.com') ? `www.${t}` : t}`;
}

export function contactFromConfig(cfg: AppConfig): FormContact {
  const links = cvLinks();
  return {
    firstName: 'Selim',
    lastName: 'Boudagga',
    email: cfg.string('contact_email'),
    phone: cfg.string('contact_phone'),
    linkedinUrl: fullUrl(cfg.string('linkedin_url')) || links.linkedin,
    githubUrl: links.github,
    city: 'Sousse',
    country: { en: 'Tunisia', fr: 'Tunisie' },
    noticePeriod: cfg.string('form_notice_period'),
    salaryExpectation: cfg.string('form_salary_expectation'),
  };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function fillMissingFormAnswers(api: sheets_v4.Sheets, spreadsheetId: string, opts: FillOptions, deps: FormDeps = {}): Promise<FillSummary> {
  const log = deps.log ?? (() => {});
  const appsTable = new SheetTable(api, spreadsheetId, APPLICATIONS);
  const apps = await appsTable.readColumns(APP_FIELDS);
  const only = opts.ids?.length ? new Set(opts.ids) : undefined;
  const todo = apps
    .filter((a) => (only ? only.has(a.id.trim()) : a.channel.trim() === 'manual' && a.send_status.trim() === 'Manual'))
    .filter((a) => opts.force || !a.form_answers.trim())
    .sort((a, b) => b.queued_at.localeCompare(a.queued_at)); // newest kits first
  const summary: FillSummary = { pending: todo.length, filled: 0, failed: 0, items: [], bySource: {}, warnings: [] };
  const selected = todo.slice(0, Math.max(0, opts.limit ?? DEFAULT_FORM_LIMIT));
  if (!selected.length) return summary;

  const cfg = await loadConfig(api, spreadsheetId);
  const jobs = await new SheetTable(api, spreadsheetId, JOBS).readColumns(JOB_FIELDS);
  const jobById = new Map(jobs.map((j) => [j.id.trim(), j]));

  let prepare = deps.prepare;
  if (!prepare) {
    const { llmOptions } = await import('../pipeline/score.js');
    const llm: CompleteJsonOptions = llmOptions(cfg, summary.warnings);
    const complete: CompleteFn = deps.complete ?? (await import('../llm/index.js')).completeJson;
    const fetcher = deps.fetcher ?? createFetcher();
    const contact = contactFromConfig(cfg);
    prepare = async (job) => {
      const spec = await readForm(job, fetcher);
      const res = await writeAnswers(job, spec, { contact, complete, llm });
      return { ...res, warnings: [...spec.warnings, ...res.warnings] };
    };
  }

  const updates = new Map<string, RowObject>();
  const flush = async () => {
    if (opts.dryRun || !updates.size) return;
    const { missing } = await appsTable.updateById(updates);
    for (const id of missing) summary.warnings.push(`application ${id} disappeared before its form answers were written`);
    updates.clear();
  };

  for (const app of selected) {
    const job = jobById.get(app.job_id.trim());
    const item: FillItem = { appId: app.id, jobId: app.job_id, title: app.job_title || job?.title || '', company: app.company || job?.company || '' };
    summary.items.push(item);
    if (!job) {
      item.error = 'job row not found';
      summary.failed++;
      continue;
    }
    const lang: Lang = (app.language.trim() || job.language.trim()) === 'fr' ? 'fr' : 'en';
    const formJob: FormJob = {
      id: job.id,
      title: app.job_title.trim() || job.title,
      company: job.company || app.company,
      source: job.source,
      url: job.url,
      applyUrl: app.apply_url || job.url,
      workMode: job.work_mode,
      city: job.city,
      locationRaw: job.location_raw,
      remoteEligibility: job.remote_eligibility,
      description: job.description,
      language: lang,
    };
    try {
      log(`form answers: ${item.title} (${item.company})…`);
      const res = await prepare(formJob);
      item.source = res.source;
      item.answers = res.answers;
      for (const w of res.warnings) summary.warnings.push(`${item.title} (${item.company}): ${w}`);
      summary.filled++;
      summary.bySource[res.source] = (summary.bySource[res.source] ?? 0) + 1;
      updates.set(app.id, { form_answers: JSON.stringify(res.answers), form_source: res.source });
      if (updates.size >= 5) await flush();
    } catch (e) {
      item.error = errMsg(e);
      summary.failed++;
      if (e instanceof LLMUnavailableError || (e instanceof Error && e.name === 'LLMUnavailableError')) {
        summary.warnings.push(`no LLM available, form answers stopped: ${errMsg(e)}`);
        break;
      }
    }
  }
  await flush();
  return summary;
}
