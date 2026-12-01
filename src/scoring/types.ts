/**
 * CONTRACT (shared by the scorer and the Sheet integration). Do not change without updating both sides.
 */
import type { CompleteJson, CompleteJsonOptions, ProviderName } from '../llm/types.js';
import type { APPLY_METHODS, LANGUAGES, RemoteEligibility } from '../sheet/schema.js';

/** Max jobs per LLM call (CLAUDE.md: batch 10). */
export const BATCH_SIZE = 10;
/** Description characters sent to the model per job (keeps a 10-job batch small). */
export const DESCRIPTION_CHARS = 3500;

/** What the scorer receives: the jobs-tab columns it needs (all strings, as read from the Sheet). */
export interface JobForScoring {
  id: string;
  source: string;
  url: string;
  title: string;
  company: string;
  location_raw: string;
  city: string;
  work_mode: string; // Remote | Hybrid | On-site
  remote_eligibility: string; // rule-based guess, the AI may correct it
  seniority: string;
  role_category: string;
  language: string; // posting language guess: en | fr | other
  salary: string;
  posted_at: string;
  description: string;
}

/** One scored job = the values written to the jobs tab (columns of the same names). */
export interface JobScore {
  id: string;
  score: number; // integer 0-100
  score_reasons: string; // English, <= 300 chars, concrete (what matches, what does not)
  remote_eligibility: RemoteEligibility | ''; // '' for on-site/hybrid jobs
  apply_method: (typeof APPLY_METHODS)[number];
  hr_email: string; // '' unless the address is written in the posting (verified by code)
  hr_name: string; // '' unless written in the posting
  recommended_channel: string; // short advice, e.g. "Email CV to jobs@x.com" / "Apply on the company portal"
  language: (typeof LANGUAGES)[number]; // language to apply in (= posting language when en/fr)
  needs_cover_letter: boolean; // the posting asks for a cover letter / lettre de motivation
  // Letter slots (templates/style_rules.json -> ai_writes_only). Filled for every job; used only if an email is sent.
  fit_focus: string; // 4-12 word noun phrase in `language`, no final period
  proof_1_id: string; // proof_bank id with type internship_final
  proof_2_id: string; // proof_bank id with type other
  greeting: string;
  salutation: string; // FR only, '' for EN
}

export interface ScoreBatchDeps {
  complete: CompleteJson;
  llm: CompleteJsonOptions;
}

export interface ScoreBatchResult {
  scores: JobScore[]; // one per input job that was scored and passed validation
  failed: Array<{ id: string; reason: string }>; // jobs to retry next run (left unscored)
  provider: ProviderName;
  model: string;
}

/**
 * Implemented in src/scoring/batch.ts:
 *   scoreBatch(jobs: JobForScoring[], deps: ScoreBatchDeps): Promise<ScoreBatchResult>
 * jobs.length <= BATCH_SIZE. One LLM call; each returned item is validated and normalized by code (see
 * src/scoring/validate.ts). Items missing or invalid go to `failed`, never to `scores`.
 */
export type ScoreBatch = (jobs: JobForScoring[], deps: ScoreBatchDeps) => Promise<ScoreBatchResult>;
