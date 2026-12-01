import type { sheets_v4 } from '@googleapis/sheets';
import type { CompleteJson, CompleteJsonOptions, ProviderName } from '../llm/types.js';
import { parseDate, nowTunisIso } from '../lib/time.js';
import { BATCH_SIZE, type JobForScoring, type JobScore, type ScoreBatch, type ScoreBatchResult } from '../scoring/types.js';
import { loadConfig, type AppConfig } from '../sheet/config.js';
import { JOBS, LLM_PROVIDERS } from '../sheet/schema.js';
import { SheetTable, type RowObject } from '../sheet/table.js';

export interface ScoringOptions {
  dryRun: boolean;
  limit?: number;
}

export interface ScoringDeps {
  scoreBatch?: ScoreBatch;
  complete?: CompleteJson;
}

export const SCORE_BANDS = ['85+', '70-84', '50-69', '25-49', '<25'] as const;
export type ScoreBand = (typeof SCORE_BANDS)[number];

export interface ScoredJobSummary {
  id: string;
  title: string;
  company: string;
  url: string;
  score: number;
  reasons: string;
}

export interface ScoringSummary {
  /** New + unscored jobs in the Sheet. */
  pending: number;
  /** Jobs selected for this run (pending capped by --limit / score_max_jobs_per_run). */
  considered: number;
  /** Jobs scored (and written, unless dry run). */
  scored: number;
  /** Jobs sent to the AI but not scored (left unscored, retried next run). */
  failed: number;
  /** Selected jobs never sent to the AI because the run stopped early. */
  skipped: number;
  byBand: Record<ScoreBand, number>;
  providers: Record<ProviderName, number>;
  warnings: string[];
  /** Scored jobs, best first. */
  results: ScoredJobSummary[];
}

/** Columns read from the jobs tab: what the scorer needs + what selection needs. */
const FIELDS = [
  'id',
  'source',
  'url',
  'title',
  'company',
  'location_raw',
  'city',
  'work_mode',
  'remote_eligibility',
  'seniority',
  'role_category',
  'language',
  'salary',
  'posted_at',
  'description',
  'status',
  'score',
] as const satisfies ReadonlyArray<keyof JobForScoring | 'status' | 'score'>;

/** Consecutive failed batches (any error) after which the run gives up. */
const MAX_CONSECUTIVE_FAILURES = 3;

export function scoreBand(score: number): ScoreBand {
  if (score >= 85) return '85+';
  if (score >= 70) return '70-84';
  if (score >= 50) return '50-69';
  if (score >= 25) return '25-49';
  return '<25';
}

export function llmOptions(cfg: AppConfig, warnings: string[]): CompleteJsonOptions {
  const isProvider = (p: string): p is ProviderName => (LLM_PROVIDERS as readonly string[]).includes(p);
  const order: ProviderName[] = [];
  for (const key of ['llm_primary', 'llm_fallback'] as const) {
    const p = cfg.string(key).toLowerCase();
    if (!p) continue;
    if (!isProvider(p)) warnings.push(`config ${key}: "${p}" is not one of ${LLM_PROVIDERS.join(', ')}, ignored`);
    else if (!order.includes(p)) order.push(p);
  }
  if (order.length === 0) {
    warnings.push('config llm_primary / llm_fallback: no valid provider, using claude, gemini');
    order.push('claude', 'gemini');
  }
  return { order, models: { claude: cfg.string('claude_model'), gemini: cfg.string('gemini_model') } };
}

function postedTime(s: string): number {
  return parseDate(s)?.getTime() ?? -Infinity;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Name check rather than instanceof: robust even if the class is loaded twice. */
function isUnavailable(err: unknown): boolean {
  return err instanceof Error && err.name === 'LLMUnavailableError';
}

function scoreRow(s: JobScore, provider: ProviderName, now: string): RowObject {
  const { id: _id, ...fields } = s;
  return { ...fields, scored_by: provider, scored_at: now, updated_at: now };
}

/**
 * Scores the jobs with status New and no score (a job is never re-scored), newest first, in batches.
 * Each batch is written as soon as it is scored (progress survives a crash). Status stays New: the next
 * build step decides Queued / Review. Failed jobs stay unscored and are retried next run.
 * dryRun: the AI is still called, nothing is written.
 */
export async function runScoring(
  api: sheets_v4.Sheets,
  spreadsheetId: string,
  opts: ScoringOptions,
  deps: ScoringDeps = {},
): Promise<ScoringSummary> {
  const cfg = await loadConfig(api, spreadsheetId);
  const warnings: string[] = [];
  const llm = llmOptions(cfg, warnings);
  const maxPerRun = cfg.number('score_max_jobs_per_run');
  const batchSize = Math.min(BATCH_SIZE, Math.max(1, Math.floor(cfg.number('score_batch_size'))));
  warnings.unshift(...cfg.warnings);

  const table = new SheetTable(api, spreadsheetId, JOBS);
  const rows = await table.readColumns(FIELDS);
  const pending = rows
    .filter((r) => r.status.trim() === 'New' && r.score.trim() === '')
    .sort((a, b) => postedTime(b.posted_at) - postedTime(a.posted_at));
  const cap = Math.max(0, Math.min(opts.limit ?? Infinity, maxPerRun));
  const selected: JobForScoring[] = pending.slice(0, cap).map(({ status: _s, score: _sc, ...job }) => job);

  const summary: ScoringSummary = {
    pending: pending.length,
    considered: selected.length,
    scored: 0,
    failed: 0,
    skipped: 0,
    byBand: { '85+': 0, '70-84': 0, '50-69': 0, '25-49': 0, '<25': 0 },
    providers: { claude: 0, gemini: 0 },
    warnings,
    results: [],
  };
  if (selected.length === 0) return summary;

  const scoreBatch = deps.scoreBatch ?? (await import('../scoring/batch.js')).scoreBatch;
  const complete = deps.complete ?? (await import('../llm/index.js')).completeJson;
  const byId = new Map(selected.map((j) => [j.id, j]));

  let consecutiveFailures = 0;
  for (let i = 0; i < selected.length; i += batchSize) {
    const batch = selected.slice(i, i + batchSize);
    let res: ScoreBatchResult;
    try {
      res = await scoreBatch(batch, { complete, llm });
    } catch (err) {
      summary.failed += batch.length;
      consecutiveFailures++;
      const rest = selected.length - i - batch.length;
      if (isUnavailable(err)) {
        summary.skipped += rest;
        warnings.push(`scoring stopped: no AI provider available (${errorMessage(err)}); ${rest} job(s) left for next run`);
        break;
      }
      warnings.push(`batch ${i / batchSize + 1} failed: ${errorMessage(err)}`);
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        summary.skipped += rest;
        warnings.push(`scoring stopped after ${consecutiveFailures} failed batches in a row; ${rest} job(s) left for next run`);
        break;
      }
      continue;
    }
    consecutiveFailures = 0;

    const inBatch = new Set(batch.map((j) => j.id));
    const scores = res.scores.filter((s) => inBatch.has(s.id));
    if (scores.length < res.scores.length) warnings.push(`batch ${i / batchSize + 1}: ignored ${res.scores.length - scores.length} score(s) for unknown ids`);
    for (const f of res.failed) warnings.push(`not scored ${byId.get(f.id)?.title ?? f.id}: ${f.reason}`);

    const written = opts.dryRun ? scores : await writeScores(table, scores, res.provider, warnings);
    summary.failed += batch.length - written.length;
    for (const s of written) {
      const job = byId.get(s.id)!;
      summary.scored++;
      summary.byBand[scoreBand(s.score)]++;
      summary.providers[res.provider]++;
      summary.results.push({ id: s.id, title: job.title, company: job.company, url: job.url, score: s.score, reasons: s.score_reasons });
    }
  }
  summary.results.sort((a, b) => b.score - a.score);
  return summary;
}

/** Writes one batch; if the batch write is rejected (e.g. one bad value), retries job by job. Returns what was written. */
async function writeScores(table: SheetTable, scores: JobScore[], provider: ProviderName, warnings: string[]): Promise<JobScore[]> {
  if (scores.length === 0) return [];
  const now = nowTunisIso();
  const keep = (missing: string[]) => {
    for (const id of missing) warnings.push(`job ${id} disappeared from the Sheet before its score was written`);
    return scores.filter((s) => !missing.includes(s.id));
  };
  try {
    const { missing } = await table.updateById(new Map(scores.map((s) => [s.id, scoreRow(s, provider, now)])));
    return keep(missing);
  } catch (err) {
    warnings.push(`batch write failed (${errorMessage(err)}), writing jobs one by one`);
  }
  const written: JobScore[] = [];
  for (const s of scores) {
    try {
      const { missing } = await table.updateById(new Map([[s.id, scoreRow(s, provider, now)]]));
      if (missing.length) warnings.push(`job ${s.id} disappeared from the Sheet before its score was written`);
      else written.push(s);
    } catch (err) {
      warnings.push(`could not write the score of job ${s.id}: ${errorMessage(err)}`);
    }
  }
  return written;
}
