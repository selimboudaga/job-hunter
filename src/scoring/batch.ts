/**
 * scoreBatch: one LLM call for up to BATCH_SIZE jobs, every reply item matched to its job BY id and validated by code.
 *
 * Error policy (decided here, the caller relies on it):
 * - jobs.length > BATCH_SIZE or duplicate input ids -> throws (programming error).
 * - The LLM call throws LLMUnavailableError -> RETHROWN unchanged. completeJson (src/llm/index.ts) only throws after
 *   trying every provider in order, so this means the provider chain ended on a provider that cannot be used at all
 *   (not configured / auth failed / binary missing): no later batch in this run can succeed, the caller should stop
 *   scoring. Nothing is lost: the jobs stay unscored and are picked up next run.
 * - Any other error from the call (rate limits exhausted, bad JSON, timeout...) -> NOT thrown: every job goes to
 *   `failed` with the error message, so the caller can log it and continue with the next batch.
 * - Reply items that are missing, unknown, duplicated or invalid -> those jobs go to `failed`, the rest to `scores`.
 * Validation warnings (fixed fields) are reported through deps.onWarning (default console.warn), never thrown.
 */
import { LLMUnavailableError } from '../llm/types.js';
import { buildSystemPrompt, buildUserPrompt, RESPONSE_SCHEMA } from './prompt.js';
import { BATCH_SIZE, type JobScore, type ScoreBatch, type ScoreBatchDeps, type ScoreBatchResult } from './types.js';
import { validateItem } from './validate.js';

/** Optional extras on top of the ScoreBatchDeps contract. */
export interface ScoreBatchExtras {
  onWarning?: (jobId: string, message: string) => void;
}

const defaultWarn = (jobId: string, message: string) => console.warn(`[score] ${jobId}: ${message}`);

const errMessage = (err: unknown): string => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));

/** Accepts {"jobs": [...]} (the schema) and, leniently, a bare array. */
function replyItems(data: unknown): unknown[] | undefined {
  if (Array.isArray(data)) return data;
  if (typeof data === 'object' && data !== null && Array.isArray((data as { jobs?: unknown }).jobs)) return (data as { jobs: unknown[] }).jobs;
  return undefined;
}

const itemId = (item: unknown): string | undefined => {
  if (typeof item !== 'object' || item === null) return undefined;
  const id = (item as { id?: unknown }).id;
  return typeof id === 'string' ? id.trim() : typeof id === 'number' ? String(id) : undefined;
};

export const scoreBatch: ScoreBatch = async (jobs, deps: ScoreBatchDeps & ScoreBatchExtras): Promise<ScoreBatchResult> => {
  if (jobs.length > BATCH_SIZE) throw new Error(`scoreBatch: ${jobs.length} jobs, max ${BATCH_SIZE} per batch`);
  const ids = new Set(jobs.map((j) => j.id));
  if (ids.size !== jobs.length) throw new Error('scoreBatch: duplicate job ids in the batch');

  const firstProvider = deps.llm.order[0] ?? 'claude';
  const fallbackMeta = { provider: firstProvider, model: deps.llm.models[firstProvider] };
  if (jobs.length === 0) return { scores: [], failed: [], ...fallbackMeta };

  const onWarning = deps.onWarning ?? defaultWarn;

  let res;
  try {
    res = await deps.complete<unknown>({ system: buildSystemPrompt(), prompt: buildUserPrompt(jobs), jsonSchema: RESPONSE_SCHEMA }, deps.llm);
  } catch (err) {
    if (err instanceof LLMUnavailableError || (err instanceof Error && err.name === 'LLMUnavailableError')) throw err;
    const reason = `LLM call failed: ${errMessage(err)}`;
    return { scores: [], failed: jobs.map((j) => ({ id: j.id, reason })), ...fallbackMeta };
  }

  const meta = { provider: res.provider, model: res.model };
  const items = replyItems(res.data);
  if (!items) {
    const reason = 'LLM reply is not {"jobs": [...]}';
    return { scores: [], failed: jobs.map((j) => ({ id: j.id, reason })), ...meta };
  }

  // Index reply items by id (first occurrence wins).
  const byId = new Map<string, unknown>();
  for (const item of items) {
    const id = itemId(item);
    if (id === undefined || !ids.has(id)) continue; // unknown / missing id: ignored
    if (byId.has(id)) onWarning(id, 'duplicate item in the reply, kept the first one');
    else byId.set(id, item);
  }

  const scores: JobScore[] = [];
  const failed: ScoreBatchResult['failed'] = [];
  for (const job of jobs) {
    const item = byId.get(job.id);
    if (item === undefined) {
      failed.push({ id: job.id, reason: 'missing from the LLM reply' });
      continue;
    }
    const v = validateItem(item, job);
    if (!v.ok) {
      failed.push({ id: job.id, reason: `invalid reply item: ${v.reason}` });
      continue;
    }
    for (const w of v.warnings) onWarning(job.id, w);
    scores.push(v.score);
  }
  return { scores, failed, ...meta };
};
