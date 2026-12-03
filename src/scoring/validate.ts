/**
 * Code-side guards on one scored item returned by the model. The model's output is never trusted blindly:
 * enums are checked, the HR email/name must literally appear in the posting, proof ids must exist with the right type,
 * letter slots must follow templates/style_rules.json. Anything fixable is fixed (with a warning); a missing id or
 * score makes the item invalid (the job goes to `failed` and is retried next run).
 */
import { readFileSync } from 'node:fs';
import { APPLY_METHODS, LANGUAGES, REMOTE_ELIGIBILITY } from '../sheet/schema.js';
import { findApplyEmails, isBlockedEmail } from './email.js';
import type { JobForScoring, JobScore } from './types.js';

// ---------------------------------------------------------------- templates (read-only, approved by Selim)

export interface Proof {
  id: string;
  type: 'internship_final' | 'other';
  tags: string[];
  en: string;
  fr: string;
}

export interface StyleRules {
  ai_writes_only: Record<string, string>;
  banned_phrases: { en: string[]; fr: string[] };
}

const TEMPLATES_DIR = new URL('../../templates/', import.meta.url);

let proofCache: Proof[] | undefined;
let styleCache: StyleRules | undefined;

/** templates/proof_bank.json (cached). */
export function proofBank(): Proof[] {
  proofCache ??= (JSON.parse(readFileSync(new URL('proof_bank.json', TEMPLATES_DIR), 'utf8')) as { proofs: Proof[] }).proofs;
  return proofCache;
}

/** templates/style_rules.json (cached). */
export function styleRules(): StyleRules {
  styleCache ??= JSON.parse(readFileSync(new URL('style_rules.json', TEMPLATES_DIR), 'utf8')) as StyleRules;
  return styleCache;
}

export const DEFAULT_PROOF_1 = 'winourent_saas';
export const DEFAULT_PROOF_2 = 'internships_breadth';
export const GENERIC_GREETING = { en: 'Dear Hiring Manager,', fr: 'Madame, Monsieur,' } as const;
export const GENERIC_SALUTATION_FR = 'Madame, Monsieur';
export const MAX_REASONS_CHARS = 300;
const MAX_CHANNEL_CHARS = 200;
const FIT_FOCUS_MIN_WORDS = 4;
const FIT_FOCUS_MAX_WORDS = 12;

type Lang = (typeof LANGUAGES)[number];

// ---------------------------------------------------------------- helpers

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const isIn = <T extends string>(list: readonly T[], v: string): v is T => (list as readonly string[]).includes(v);
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EMAIL_RE = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/**
 * Banned phrase matcher: case-insensitive, whole words (so FR "de plus" does not hit "de plusieurs"), but tolerant of
 * plural/feminine endings (so "passionné" also hits "passionnée", "dynamique" hits "dynamiques").
 */
export function findBannedPhrase(text: string, lang: Lang): string | undefined {
  for (const phrase of styleRules().banned_phrases[lang]) {
    const wordStart = /^[\p{L}\p{N}]/u.test(phrase);
    const wordEnd = /[\p{L}\p{N}]$/u.test(phrase);
    const re = new RegExp(
      (wordStart ? '(?<![\\p{L}\\p{N}])' : '') + escapeRe(phrase) + (wordEnd ? '(?:e|s|es)?(?![\\p{L}\\p{N}])' : ''),
      'iu',
    );
    if (re.test(text)) return phrase;
  }
  return undefined;
}

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return /^(true|yes|oui|1)$/i.test(v.trim());
  return false;
}

function toScore(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** Greeting allowed by style_rules: personalized (Ms/Mr + last name) or generic. Returns the normalized form or undefined. */
function checkGreeting(greeting: string, lang: Lang, hrName: string): string | undefined {
  const g = oneLine(greeting);
  if (g === GENERIC_GREETING[lang]) return g;
  const m = lang === 'en' ? /^Dear (Ms|Mr)\.? ([\p{L}][\p{L}'’ -]*),$/u.exec(g) : /^(Madame|Monsieur) ([\p{L}][\p{L}'’ -]*),$/u.exec(g);
  if (!m) return undefined;
  const lastName = m[2]!.trim();
  // A personalized greeting needs a known contact whose name contains that last name.
  if (!hrName || !hrName.toLowerCase().includes(lastName.toLowerCase())) return undefined;
  return lang === 'en' ? `Dear ${m[1]} ${lastName},` : `${m[1]} ${lastName},`;
}

/** FR salutation implied by a (valid) FR greeting. */
function salutationFor(greeting: string): string {
  if (greeting.startsWith('Madame,')) return GENERIC_SALUTATION_FR;
  if (greeting.startsWith('Madame ')) return 'Madame';
  if (greeting.startsWith('Monsieur ')) return 'Monsieur';
  return GENERIC_SALUTATION_FR;
}

// ---------------------------------------------------------------- validateItem

export type ValidateResult = { ok: true; score: JobScore; warnings: string[] } | { ok: false; reason: string };

const EN_FUNCTION_WORDS = /\b(the|and|of|with|for|to|in|on|building|development)\b/i;
const FR_FUNCTION_WORDS = /\b(le|la|les|des|du|de|d'|et|avec|pour|sur|au|aux|d[ée]veloppement)\b/i;

/** True when a short phrase is clearly in the other language (has its function words and none of the expected ones). */
export function fitFocusWrongLanguage(phrase: string, language: 'en' | 'fr'): boolean {
  const en = EN_FUNCTION_WORDS.test(phrase);
  const fr = FR_FUNCTION_WORDS.test(phrase.replace(/’/g, "'"));
  return language === 'fr' ? en && !fr : fr && !en;
}

export function validateItem(raw: unknown, job: JobForScoring): ValidateResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'reply item is not an object' };
  const r = raw as Record<string, unknown>;
  if (str(r.id) !== job.id) return { ok: false, reason: `reply item id ${JSON.stringify(r.id)} does not match job id` };
  const score = toScore(r.score);
  if (score === undefined) return { ok: false, reason: `missing or invalid score ${JSON.stringify(r.score)}` };

  const warnings: string[] = [];
  const warn = (msg: string) => warnings.push(msg);
  if (typeof r.score !== 'number') warn(`score given as ${typeof r.score}, coerced`);
  else if (r.score !== score) warn(`score ${r.score} normalized to ${score}`);

  const description = job.description.toLowerCase();

  // language
  let language: Lang;
  const rawLang = str(r.language).toLowerCase();
  if (isIn(LANGUAGES, rawLang)) language = rawLang;
  else {
    language = job.language === 'fr' ? 'fr' : 'en';
    warn(`invalid language ${JSON.stringify(r.language)}, using ${language}`);
  }

  // remote_eligibility
  let remote_eligibility: JobScore['remote_eligibility'];
  const rawElig = str(r.remote_eligibility);
  if (rawElig === '' || isIn(REMOTE_ELIGIBILITY, rawElig)) remote_eligibility = rawElig;
  else {
    const fallback = job.remote_eligibility.trim();
    remote_eligibility = fallback === '' || isIn(REMOTE_ELIGIBILITY, fallback) ? fallback : job.work_mode === 'Remote' ? 'Unknown' : '';
    warn(`invalid remote_eligibility ${JSON.stringify(r.remote_eligibility)}, using ${JSON.stringify(remote_eligibility)}`);
  }

  // hr_email: must look like an email AND be written in the posting, and not be an accommodation/privacy/no-reply address
  let hr_email = str(r.hr_email).replace(/^mailto:/i, '');
  if (hr_email && !(EMAIL_RE.test(hr_email) && description.includes(hr_email.toLowerCase()))) {
    warn(`hr_email ${JSON.stringify(hr_email)} not found in the posting, removed`);
    hr_email = '';
  }
  if (hr_email && isBlockedEmail(hr_email)) {
    warn(`hr_email ${JSON.stringify(hr_email)} is not an application address, removed`);
    hr_email = '';
  }
  // Code check on the whole posting (the AI sees only its start): an address presented for the CV wins
  const found = findApplyEmails(job.description);
  const best = found[0];
  const aiFound = found.find((f) => f.email.toLowerCase() === hr_email.toLowerCase());
  if (best && (!hr_email || (best.strong && !aiFound?.strong))) {
    if (hr_email) warn(`hr_email ${JSON.stringify(hr_email)} replaced by ${JSON.stringify(best.email)} (the posting asks for the CV there)`);
    hr_email = best.email;
  }
  const emailApply = found.some((f) => f.strong && f.email.toLowerCase() === hr_email.toLowerCase());

  // apply_method
  let apply_method: JobScore['apply_method'];
  const rawMethod = str(r.apply_method).toLowerCase();
  if (isIn(APPLY_METHODS, rawMethod)) apply_method = rawMethod;
  else {
    apply_method = hr_email ? 'email' : 'portal';
    warn(`invalid apply_method ${JSON.stringify(r.apply_method)}, using ${apply_method}`);
  }
  let recommended_channel = oneLine(str(r.recommended_channel)).slice(0, MAX_CHANNEL_CHARS);
  if (emailApply && (apply_method !== 'email' || !recommended_channel.toLowerCase().includes(hr_email.toLowerCase()))) {
    if (apply_method !== 'email') warn(`apply_method ${apply_method} -> email: the posting asks for the CV at ${hr_email}`);
    apply_method = 'email';
    recommended_channel = `Email your CV to ${hr_email}`;
  }
  if (apply_method === 'email' && !hr_email) {
    apply_method = 'portal';
    recommended_channel = 'Apply on the job board or company site (no email address written in the posting).';
    warn('apply_method email without a verified hr_email, downgraded to portal');
  }

  // hr_name: must be written in the posting
  let hr_name = oneLine(str(r.hr_name));
  if (hr_name && !description.includes(hr_name.toLowerCase())) {
    warn(`hr_name ${JSON.stringify(hr_name)} not found in the posting, removed`);
    hr_name = '';
  }

  // proofs
  const bank = proofBank();
  const pickProof = (field: 'proof_1_id' | 'proof_2_id', type: Proof['type'], fallback: string): string => {
    const id = str(r[field]);
    if (bank.some((p) => p.id === id && p.type === type)) return id;
    warn(`${field} ${JSON.stringify(r[field])} is not a ${type} proof, using ${fallback}`);
    return fallback;
  };
  const proof_1_id = pickProof('proof_1_id', 'internship_final', DEFAULT_PROOF_1);
  const proof_2_id = pickProof('proof_2_id', 'other', DEFAULT_PROOF_2);

  // fit_focus: 4-12 words, no final period, no banned phrase
  let fit_focus = oneLine(str(r.fit_focus)).replace(/[.\s]+$/, '');
  const words = fit_focus ? fit_focus.split(' ').length : 0;
  if (words < FIT_FOCUS_MIN_WORDS || words > FIT_FOCUS_MAX_WORDS) {
    warn(`fit_focus has ${words} words (needs ${FIT_FOCUS_MIN_WORDS}-${FIT_FOCUS_MAX_WORDS}), blanked`);
    fit_focus = '';
  } else {
    const banned = findBannedPhrase(fit_focus, language);
    if (banned) {
      warn(`fit_focus contains banned phrase ${JSON.stringify(banned)}, blanked`);
      fit_focus = '';
    }
  }
  // A fit_focus in the other language would put e.g. an English phrase inside a French letter (manual kits use it
  // even when auto-send is blocked). Treat the item as invalid: the job stays unscored and is retried next run.
  if (fit_focus && fitFocusWrongLanguage(fit_focus, language)) {
    return { ok: false, reason: `fit_focus is not written in ${language === 'fr' ? 'French' : 'English'}: ${JSON.stringify(fit_focus)}` };
  }

  // greeting / salutation
  let greeting = checkGreeting(str(r.greeting), language, hr_name);
  if (!greeting) {
    greeting = GENERIC_GREETING[language];
    warn(`greeting ${JSON.stringify(r.greeting)} not allowed, using ${JSON.stringify(greeting)}`);
  }
  let salutation = '';
  if (language === 'fr') {
    salutation = salutationFor(greeting);
    if (oneLine(str(r.salutation)) !== salutation) warn(`salutation ${JSON.stringify(r.salutation)} replaced by ${JSON.stringify(salutation)}`);
  }

  return {
    ok: true,
    warnings,
    score: {
      id: job.id,
      score,
      score_reasons: oneLine(str(r.score_reasons)).slice(0, MAX_REASONS_CHARS),
      remote_eligibility,
      apply_method,
      hr_email,
      hr_name,
      recommended_channel,
      language,
      needs_cover_letter: toBool(r.needs_cover_letter),
      fit_focus,
      proof_1_id,
      proof_2_id,
      greeting,
      salutation,
    },
  };
}
