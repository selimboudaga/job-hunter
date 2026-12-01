/**
 * Letter builder: fills the FINAL templates (templates/, approved by Selim) with code values + the AI's slots, exactly like
 * scripts/render_preview.py, and runs style_rules.json -> checks_before_auto_send. Never rewrites template text.
 * Bad data never throws: it shows up in `checks.failures` (then no auto-send, the kit still goes to Review).
 */
import { readFileSync } from 'node:fs';
import { detectLanguage } from '../pipeline/normalize.js';
import { fold, termMatcher } from '../lib/text.js';
import { findBannedPhrase, proofBank, styleRules, type Proof, type StyleRules } from '../scoring/validate.js';
import { cleanJobTitle } from './title.js';
import type { BuildLetters, Lang, LetterInput, LetterOutput } from './types.js';

// ---------------------------------------------------------------- templates (read once)

const TEMPLATES_DIR = new URL('../../templates/', import.meta.url);

type PerLang<T> = Record<Lang, T>;
interface CodeValues {
  location_line: PerLang<{ onsite_tn: string; remote: string }>;
  source_phrase: PerLang<string>;
  cover_letter_phrase: PerLang<string>;
  availability: PerLang<string>;
  headline: PerLang<string>;
  opening_stack: PerLang<string>;
}

interface Templates {
  html: string;
  coverLetter: PerLang<string>;
  email: PerLang<string>;
}

let templatesCache: Templates | undefined;

/** Reads templates/ once. Throws if a file is missing (programming/deploy error, not bad data). */
function templates(): Templates {
  if (!templatesCache) {
    const read = (name: string): string => readFileSync(new URL(name, TEMPLATES_DIR), 'utf8').replace(/\r\n?/g, '\n');
    templatesCache = {
      html: read('cover_letter.html'),
      coverLetter: { en: read('cover_letter.en.md'), fr: read('cover_letter.fr.md') },
      email: { en: read('email.en.md'), fr: read('email.fr.md') },
    };
  }
  return templatesCache;
}

function codeValues(): CodeValues {
  return (styleRules() as StyleRules & { code_values: CodeValues }).code_values;
}

// ---------------------------------------------------------------- code-filled values

/** jobs.source -> name written in "published on X". '' = publisher unknown or company site (no phrase). */
const SOURCE_DISPLAY: Record<string, string> = {
  Remotive: 'Remotive',
  RemoteOK: 'Remote OK',
  WeWorkRemotely: 'We Work Remotely',
  Himalayas: 'Himalayas',
  Jobicy: 'Jobicy',
  Arbeitnow: 'Arbeitnow',
  Keejob: 'Keejob',
  Tanitjobs: 'Tanitjobs',
  TunisieTravail: 'Tunisie Travail',
  Emploitic: 'Emploitic',
  OptionCarriere: 'Optioncarriere',
  Greenhouse: '', // company careers site
  Lever: '',
  Ashby: '',
  JSearch: '', // aggregator: the real publisher is unknown
  GmailAlert: '',
  Manual: '',
};

export function sourceDisplayName(source: string): string {
  return SOURCE_DISPLAY[source.trim()] ?? '';
}

/** ", published on Keejob" / " (offre publiée sur Keejob)", or '' when the publisher is unknown. */
export function sourcePhrase(source: string, lang: Lang): string {
  const name = sourceDisplayName(source);
  return name ? codeValues().source_phrase[lang].replace('{source}', name) : '';
}

/**
 * Backends from the CV, in priority order (style_rules opening_stack _rule). NestJS is the default pair, so naming it
 * keeps the default even if another backend is also named.
 */
const BACKENDS: { name: string; match: (text: string) => string | undefined }[] = [
  { name: 'NestJS', match: termMatcher(['nestjs', 'nest.js', 'nest js']) },
  { name: 'Node.js', match: termMatcher(['node.js', 'nodejs', 'node js', 'express.js', 'expressjs']) },
  { name: 'Spring Boot', match: termMatcher(['spring boot', 'springboot', 'spring framework', 'spring mvc', 'java/spring', 'java spring']) },
  { name: 'FastAPI', match: termMatcher(['fastapi', 'fast api']) },
  // ".NET": termMatcher refuses a letter before the dot (so "example.net" is not a hit); "ASP.NET" is listed separately.
  { name: '.NET', match: termMatcher(['.net', 'asp.net', 'dotnet', '.net core']) },
  { name: 'Flask', match: termMatcher(['flask']) },
];
/** Bare "Node" (e.g. "Node/React") but not "nodes" (cluster nodes). */
const BARE_NODE = /(?<![\p{L}\p{N}.])node(?![\p{L}\p{N}])(?!\.)/u;

/** Name of the backend used in opening_stack ('NestJS' = default pair). */
export function detectBackend(text: string): string {
  for (const b of BACKENDS) {
    if (b.match(text)) return b.name;
    if (b.name === 'Node.js' && BARE_NODE.test(fold(text))) return b.name;
  }
  return 'NestJS';
}

/** "NestJS and React" (default) or "<backend> and React" / "<backend> et React". */
export function openingStack(title: string, description: string, lang: Lang): string {
  const backend = detectBackend(`${title}\n${description}`);
  if (backend === 'NestJS') return codeValues().opening_stack[lang];
  return lang === 'en' ? `${backend} and React` : `${backend} et React`;
}

export function locationLine(workMode: string, lang: Lang): string {
  const v = codeValues().location_line[lang];
  return workMode.trim().toLowerCase() === 'remote' ? v.remote : v.onsite_tn;
}

// ---------------------------------------------------------------- filling (port of scripts/render_preview.py)

const oneLine = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** {{name}} -> value. Unknown names are left in place so the "no {{ left" check catches them. Values are not re-scanned. */
export function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (m, key: string) => (Object.hasOwn(vars, key) ? vars[key]! : m));
}

/** Same as Python html.escape(s, quote=True). */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

/** First line "Subject: …" / "Objet : …" -> subject; rest -> body (trimmed). */
export function splitSubject(md: string): { subject: string; body: string } {
  const text = md.replace(/\r\n?/g, '\n').trim();
  const nl = text.indexOf('\n');
  const first = nl === -1 ? text : text.slice(0, nl);
  const body = nl === -1 ? '' : text.slice(nl + 1).trim();
  const colon = first.indexOf(':');
  return { subject: (colon === -1 ? first : first.slice(colon + 1)).trim(), body };
}

const paragraphs = (body: string): string[] =>
  body
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

const SIGNATURE_NAME = 'Selim Boudagga'; // printed by cover_letter.html under the body (<p class="sign">)
const HEADER_LOCATION: PerLang<string> = { en: 'Sousse, Tunisia', fr: 'Sousse, Tunisie' };

/** cover_letter.html: page vars escaped, body paragraphs as <p>…</p> in {{{body_html}}}. Asset URLs stay relative. */
function renderHtml(pageVars: Record<string, string>, paras: string[]): string {
  const tpl = templates().html;
  const BODY = '{{{body_html}}}';
  const at = tpl.indexOf(BODY);
  if (at === -1) throw new Error('templates/cover_letter.html has no {{{body_html}}} placeholder');
  const escaped = Object.fromEntries(Object.entries(pageVars).map(([k, v]) => [k, escapeHtml(v)]));
  const bodyHtml = paras.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
  return fill(tpl.slice(0, at), escaped) + bodyHtml + fill(tpl.slice(at + BODY.length), escaped);
}

// ---------------------------------------------------------------- checks

const FIT_FOCUS_MIN_WORDS = 4;
const FIT_FOCUS_MAX_WORDS = 12;
const GREETING_RE: PerLang<RegExp> = { en: /^Dear \S.*,$/u, fr: /^(?:Madame|Monsieur)\b.*,$/u };
const FR_SALUTATIONS = ['Madame', 'Monsieur', 'Madame, Monsieur'];
const PLACEHOLDER_RE = /\{\{|\}\}/;
const EN_STOPWORDS = new Set(['the', 'and', 'with', 'you', 'our', 'for', 'will', 'are', 'to', 'of', 'we', 'your', 'team', 'is', 'in']);

/**
 * Language of a text when detectLanguage is confident, else undefined. detectLanguage returns 'en' both when the text is
 * English and when it has too few stopwords to tell, so an 'en' answer is only trusted with 3+ English stopwords.
 */
export function confidentLanguage(text: string): Lang | undefined {
  const d = detectLanguage(text);
  if (d === 'fr') return 'fr';
  if (d !== 'en') return undefined;
  const words = fold(text.slice(0, 4000)).match(/\p{L}+/gu) ?? [];
  return words.filter((w) => EN_STOPWORDS.has(w)).length >= 3 ? 'en' : undefined;
}

const includesCi = (hay: string, needle: string): boolean => hay.toLowerCase().includes(needle.toLowerCase());

/** Company and title are not Selim's wording: blank them before the banned-phrase scan ("Dynamic Labs" is fine). */
function withoutNames(text: string, names: string[]): string {
  let t = text;
  for (const n of names.filter(Boolean)) t = t.split(n).join(' ');
  return t;
}

// ---------------------------------------------------------------- builder

export const buildLetters: BuildLetters = (input: LetterInput): LetterOutput => {
  const { job, slots, contact } = input;
  const lang: Lang = job.language === 'fr' ? 'fr' : 'en';
  const cv = codeValues();
  const failures: string[] = [];

  const jobTitle = cleanJobTitle(job.title ?? '', lang);
  const company = oneLine(job.company);
  const fitFocus = oneLine(slots.fit_focus);
  const greeting = oneLine(slots.greeting);
  const salutation = lang === 'fr' ? oneLine(slots.salutation) : '';

  // proofs: unknown id or wrong type -> empty text + failure
  const bank = proofBank();
  const proofText = (field: 'proof_1_id' | 'proof_2_id', type: Proof['type']): string => {
    const id = oneLine(slots[field]);
    const p = bank.find((x) => x.id === id);
    if (!p) failures.push(`${field} "${id}" is not in proof_bank`);
    else if (p.type !== type) failures.push(`${field} "${id}" has type ${p.type}, expected ${type}`);
    return p?.[lang] ?? '';
  };

  const vars: Record<string, string> = {
    job_title: jobTitle,
    company,
    source_phrase: sourcePhrase(job.source ?? '', lang),
    opening_stack: openingStack(job.title ?? '', job.description ?? '', lang),
    location_line: locationLine(job.work_mode ?? '', lang),
    cover_letter_phrase: input.attachCoverLetter ? cv.cover_letter_phrase[lang] : '',
    availability: cv.availability[lang],
    headline: cv.headline[lang],
    proof_1: proofText('proof_1_id', 'internship_final'),
    proof_2: proofText('proof_2_id', 'other'),
    greeting,
    salutation,
    fit_focus: fitFocus,
    phone: oneLine(contact.phone),
    email: oneLine(contact.email),
    linkedin_url: oneLine(contact.linkedinUrl),
  };

  const t = templates();
  const email = splitSubject(fill(t.email[lang], vars));
  const letter = splitSubject(fill(t.coverLetter[lang], vars));
  const paras = paragraphs(letter.body);
  const coverLetterText = `${paras.join('\n\n')}\n${SIGNATURE_NAME}`;
  const coverLetterHtml = renderHtml(
    {
      ...vars,
      // the template writes href="https://{{linkedin_url}}": strip a scheme given in the config to avoid https://https://
      linkedin_url: vars.linkedin_url!.replace(/^https?:\/\//i, ''),
      lang,
      location: HEADER_LOCATION[lang],
      subject_line: letter.subject,
    },
    paras,
  );

  // 0. required data
  if (!company) failures.push('company is empty');
  if (!jobTitle) failures.push('job title is empty');
  if (!vars.phone) failures.push('contact phone is empty');
  if (!vars.email) failures.push('contact email is empty');
  if (!vars.linkedin_url) failures.push('contact LinkedIn URL is empty');

  // 1. no placeholder left
  const outputs: [string, string][] = [
    ['email subject', email.subject],
    ['email body', email.body],
    ['cover letter text', coverLetterText],
    ['cover letter HTML', coverLetterHtml],
  ];
  for (const [name, text] of outputs) {
    if (PLACEHOLDER_RE.test(text)) failures.push(`unfilled placeholder left in ${name}`);
  }

  // 2. company and title appear
  for (const [name, text] of [['email body', email.body], ['cover letter text', coverLetterText]] as const) {
    if (company && !includesCi(text, company)) failures.push(`company missing from ${name}`);
    if (jobTitle && !includesCi(text, jobTitle)) failures.push(`job title missing from ${name}`);
  }

  // 3. banned phrases (same matcher as the scorer)
  for (const [name, text] of [['email subject', email.subject], ['email body', email.body], ['cover letter text', coverLetterText]] as const) {
    const banned = findBannedPhrase(withoutNames(text, [company, jobTitle]), lang);
    if (banned) failures.push(`banned phrase "${banned}" in ${name}`);
  }

  // 4. fit_focus length
  const words = fitFocus ? fitFocus.split(' ').length : 0;
  if (!fitFocus) failures.push('fit_focus is empty');
  else if (words < FIT_FOCUS_MIN_WORDS || words > FIT_FOCUS_MAX_WORDS) {
    failures.push(`fit_focus has ${words} words (needs ${FIT_FOCUS_MIN_WORDS}-${FIT_FOCUS_MAX_WORDS})`);
  }

  // 5. language
  if (!GREETING_RE[lang].test(greeting)) failures.push(`greeting "${greeting}" is not a ${lang.toUpperCase()} greeting`);
  if (lang === 'fr') {
    // same mapping as the scorer: "Madame, Monsieur," -> "Madame, Monsieur"; "Madame X," -> "Madame"; "Monsieur X," -> "Monsieur"
    const expected = greeting.startsWith('Madame,') ? 'Madame, Monsieur' : greeting.startsWith('Madame ') ? 'Madame' : greeting.startsWith('Monsieur ') ? 'Monsieur' : undefined;
    if (!FR_SALUTATIONS.includes(salutation)) failures.push(`salutation "${salutation}" must be Madame, Monsieur or "Madame, Monsieur"`);
    else if (expected && salutation !== expected) failures.push(`salutation "${salutation}" does not match greeting "${greeting}"`);
  }
  const fitLang = fitFocus ? confidentLanguage(fitFocus) : undefined;
  if (fitLang && fitLang !== lang) failures.push(`fit_focus looks ${fitLang.toUpperCase()} in a ${lang.toUpperCase()} letter`);
  const postingLang = confidentLanguage(`${job.title ?? ''}\n${job.description ?? ''}`);
  if (postingLang && postingLang !== lang) failures.push(`posting looks ${postingLang.toUpperCase()} but the letter is ${lang.toUpperCase()}`);

  return {
    lang,
    jobTitle,
    emailSubject: email.subject,
    emailBody: email.body,
    coverLetterSubject: letter.subject,
    coverLetterText,
    coverLetterHtml,
    checks: { ok: failures.length === 0, failures },
  };
};
