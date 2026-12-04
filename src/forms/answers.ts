/**
 * Answers for an application form, from the CV only.
 *   - Code fills what is a plain fact (name, contact, links, city, country, nationality, notice period, salary from the
 *     config, files to upload, consent boxes, "how did you hear", voluntary EEO questions left to Selim).
 *   - One LLM call per job writes the rest (JSON), with the CV text, the profile, the approved proof sentences and the
 *     posting. Questions the CV cannot answer (grades, references, personal or legal decisions) get '' and a note.
 *   - Code validates every LLM answer: exact option text for choices, digits for numbers, lengths, banned phrases
 *     (templates/style_rules.json), every number must exist in the facts, required answers are never silently empty.
 *     One repair round with the errors; still invalid -> FormAnswerError (the kit keeps no answers, retried next run).
 */
import { sourceDisplayName } from '../letters/build.js';
import type { CompleteJsonOptions, CompleteJsonResult, LLMRequest } from '../llm/types.js';
import { fold } from '../lib/text.js';
import { CANDIDATE_PROFILE } from '../scoring/profile.js';
import { findBannedPhrase, proofBank, styleRules } from '../scoring/validate.js';
import { cvLinks, cvText } from './cv.js';
import type { FormAnswer, FormContact, FormField, FormJob, FormResult, FormSpec, Lang } from './types.js';

export const SHORT_MAX = 150;
export const LINK_MAX = 300;
export const LONG_MAX = 900;
const NOTE_MAX = 220;
const DESCRIPTION_MAX = 6000;

export type CompleteFn = <T>(req: LLMRequest, opts: CompleteJsonOptions) => Promise<CompleteJsonResult<T>>;

export interface AnswerDeps {
  contact: FormContact;
  complete: CompleteFn;
  llm: CompleteJsonOptions;
}

export class FormAnswerError extends Error {
  constructor(
    message: string,
    readonly problems: string[],
  ) {
    super(message);
    this.name = 'FormAnswerError';
  }
}

// ---------------------------------------------------------------- deterministic answers

const L = (lang: Lang, en: string, fr: string) => (lang === 'fr' ? fr : en);
const short = (label: string, max = 80) => label.length <= max;
const DECLINE = /decline|don.?t wish|do not wish|prefer not|not to (say|answer|disclose)|ne (souhaite|pas)/i;
/** Self-identification questions (also when the form asks them as regular questions). Folded label. */
const EEO_RE = /\b(gender|sex|race|racial|ethnic\w*|disabilit\w*|veteran|sexual orientation|transgender|pronouns?|religio\w*|genre|handicap)\b/;
const CONSENT = /privacy|gdpr|rgpd|consent|acknowledg|data (processing|protection)|terms|policy|confidentialit|donn[ée]es personnelles|j.?accepte|i agree|by submitting/i;

/** Option of a choice field matching `want` (exact, then case/accent-insensitive, then "contains"). */
export function matchOption(options: readonly string[], want: string): string | undefined {
  const w = fold(want).trim();
  if (!w) return undefined;
  return options.find((o) => o === want) ?? options.find((o) => fold(o).trim() === w) ?? options.find((o) => fold(o).includes(w));
}

function localizedNotice(contact: FormContact, lang: Lang): string {
  const n = contact.noticePeriod.trim() || 'Available immediately';
  if (lang === 'fr' && /^available immediately$/i.test(n)) return 'Disponible immédiatement';
  return n;
}

/** Answer written by code, or undefined when the question goes to the LLM. */
export function deterministicAnswer(field: FormField, job: FormJob, c: FormContact): FormAnswer | undefined {
  const lang = job.language;
  const label = field.label.trim();
  const l = fold(label);
  const a = (answer: string, note = ''): FormAnswer => ({ label, answer, kind: field.kind, required: field.required, note });
  const choice = (want: string, note = ''): FormAnswer | undefined => {
    if (field.kind !== 'choice') return a(want, note);
    const opt = matchOption(field.options ?? [], want);
    return opt ? a(opt, note) : undefined;
  };

  // files
  if (field.kind === 'file') {
    if (/resume|\bcv\b|curriculum/.test(l)) return a('', `Upload cv_${lang}.pdf`);
    if (/cover|motivation/.test(l)) return a('', 'Upload the cover letter PDF from the kit (or paste its text)');
    return a('', 'File not prepared: upload what the form asks for');
  }

  // voluntary self-identification (EEO): Selim's choice, never answered for him
  if (field.personal || EEO_RE.test(l)) {
    const decline = (field.options ?? []).find((o) => DECLINE.test(o));
    return a('', decline ? `Voluntary, your choice (you can pick "${decline}")` : 'Voluntary, your choice');
  }

  // consent boxes with a single "I agree" option, or a Yes/No privacy consent
  if (field.kind === 'choice' && CONSENT.test(l)) {
    const opts = field.options ?? [];
    if (opts.length === 1) return a(opts[0]!, 'Consent box: read the notice, then tick it');
    if (opts.some((o) => /^yes$/i.test(o)) && /consent|privacy|gdpr|rgpd|personal data|donn[ée]es personnelles|by submitting/.test(l) && !/future|other (roles|positions)|marketing|newsletter/.test(l)) {
      return choice('Yes', 'Consent to process your data for this application: needed to apply');
    }
  }

  if (short(label)) {
    if (/preferred (first )?name|name you.?d prefer|what would you like us to call you|nom d.?usage/.test(l)) return choice(c.firstName);
    if (/^(legal\s+)?(first|given)\s*name|^pr[ée]nom$|^pr[ée]nom\b(?!.*\bnom\b)/.test(l)) return choice(c.firstName);
    if (/^(legal\s+)?(last|family)\s*name|^surname|^nom( de famille)?$/.test(l)) return choice(c.lastName);
    if (/^(your )?(full |legal )?name$|^nom (et|&) pr[ée]nom|^pr[ée]nom (et|&) nom|^nom complet/.test(l)) return choice(`${c.firstName} ${c.lastName}`);
    if (/e-?mail|courriel/.test(l) && short(label, 40)) return a(c.email);
    if (/country code|indicatif/.test(l)) return choice('+216', field.kind === 'choice' ? '' : 'Tunisia');
    if (/phone|t[ée]l[ée]phone|mobile|gsm|whatsapp/.test(l) && short(label, 40)) return a(c.phone);
    if (/linkedin/.test(l)) return a(c.linkedinUrl);
    if (/github/.test(l)) {
      if (/user ?name|handle|pseudo/.test(l)) return a(c.githubUrl.replace(/^.*github\.com\//, '').replace(/\/$/, ''));
      return a(c.githubUrl);
    }
    if (/website|portfolio|personal site|site (web|internet|personnel)|\bblog\b/.test(l)) {
      const portfolio = cvLinks().portfolio;
      return a(c.githubUrl, portfolio ? `GitHub profile. Your portfolio site is left out, as in the letters; paste ${portfolio} if you want it` : 'GitHub profile');
    }
    if (/nationalit|citizenship|citoyennet/.test(l)) return choice(L(lang, 'Tunisian', 'Tunisienne'));
    if (/^(current |home )?country|country of residence|current country|which country do you (currently )?(live|reside|work)|in which country do you currently (live|reside|work|work in)|^pays/.test(l)) {
      return choice(c.country[lang]) ?? choice('Tunisia');
    }
    if (/^(current )?location$|^(current )?city|^ville|where are you (currently )?(based|located)|city of residence|lieu de r[ée]sidence|^(home |postal )?address|^adresse/.test(l)) {
      const note = /address|adresse/.test(l) ? L(lang, 'Street address is not on your CV: add it if the form needs it', 'Street address is not on your CV: add it if the form needs it') : '';
      return choice(`${c.city}, ${c.country[lang]}`, note);
    }
    if (/current (company|employer)|employeur actuel|soci[ée]t[ée] actuelle|entreprise actuelle/.test(l)) {
      return a('', 'No current employer (fresh graduate). Last internship: Celestial Wave Digital, ended Sep 2026');
    }
    if (
      /notice period|pr[ée]avis|when can you start|earliest start|start date|date de (d[ée]but|disponibilit)|^disponibilit|availability to start|available to start/.test(l) &&
      !/hours|heures|per week|par semaine|interview|entretien/.test(l)
    ) {
      if (field.kind === 'date') return a('', 'Available immediately: pick the earliest date');
      return choice(localizedNotice(c, lang));
    }
    if (/how did you (hear|find|learn)|where did you (hear|find|see)|comment avez-vous (connu|trouv|entendu)|source of (application|referral)/.test(l)) {
      const name = sourceDisplayName(job.source) || (job.source === 'JSearch' ? '' : job.source);
      if (field.kind === 'choice') {
        const opts = field.options ?? [];
        const exact = name ? matchOption(opts, name) : undefined;
        if (exact) return a(exact);
        const board = opts.find((o) => /job board|jobboard|job site|online job|site d.?emploi/i.test(o)) ?? opts.find((o) => /^other|^autre/i.test(o));
        return board ? a(board, name ? `Found on ${name}` : 'Found through a job search engine') : undefined;
      }
      return a(name || L(lang, 'Online job search', "Recherche d'emploi en ligne"));
    }
  }

  // salary (also long labels: "What is your salary expectation for this position? (In USD per month)")
  if (/salary|compensation|pay expectation|desired pay|expected pay|hourly rate|daily rate|\brate\b|r[ée]mun[ée]ration|salaire|pr[ée]tentions?/.test(l) && field.kind !== 'choice') {
    const unit = /hour|heure|daily|\bday\b|jour/.test(l) ? 'The form asks for an hourly/daily rate: check the unit. ' : '';
    if (c.salaryExpectation.trim()) return a(c.salaryExpectation.trim(), `${unit}From config form_salary_expectation: check the currency the form asks for`.trim());
    if (field.kind === 'number') return a('', `${unit}Needs a number: set form_salary_expectation in config`.trim());
    return a(
      L(lang, 'Open to discussion, depending on the role and the overall package.', 'Ouvert à la discussion, selon le poste et l’ensemble de la rémunération.'),
      `${unit}Set form_salary_expectation in config to give a figure`.trim(),
    );
  }
  return undefined;
}

// ---------------------------------------------------------------- LLM prompt

export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { i: { type: 'integer' }, answer: { type: 'string' }, note: { type: 'string' } },
        required: ['i', 'answer', 'note'],
      },
    },
  },
  required: ['answers'],
} as const;

function factsBlock(lang: Lang, c: FormContact): string {
  const proofs = proofBank().map((p) => `- ${p[lang]}`).join('\n');
  return `CONTACT
- Name: ${c.firstName} ${c.lastName}. Email: ${c.email}. Phone: ${c.phone}.
- LinkedIn: ${c.linkedinUrl}. GitHub: ${c.githubUrl}.
- Lives in ${c.city}, ${c.country.en} (UTC+1, Central European Time all year, no daylight saving). Tunisian citizen.
- Availability: ${c.noticePeriod || 'Available immediately'}.

PROFILE (summary of the CV)
${CANDIDATE_PROFILE}

CV (full text, ${lang === 'fr' ? 'French' : 'English'} version)
${cvText(lang)}

APPROVED SENTENCES (from his cover letters; you may reuse their facts)
${proofs}`;
}

export function buildSystemPrompt(lang: Lang, c: FormContact, bannedPhrases: readonly string[]): string {
  const language = lang === 'fr' ? 'French' : 'English';
  return `You prepare the answers Selim Boudagga will paste into a job application form. Selim is a junior full-stack software engineer (graduated 2026) living in Sousse, Tunisia.

FACTS: use ONLY the facts below. They are the whole truth about him.
${factsBlock(lang, c)}

RULES
1. Never invent anything: no experience, employer, client, tool, number, date, grade, certificate, award, reference, personal detail or opinion that is not in the facts. The CV lists ALL his jobs (5 internships, no full-time job yet).
2. If the facts do not answer a question (degree grades, GPA, high-school results, references, ID or permit numbers, date of birth, address, whether he will accept a policy, travel or legal commitment, side business, criminal record…), answer "" and write in "note" what Selim must decide or fill in himself. Never guess.
3. Experience: about 1 year in total, all internships (2023 to 2026; the longest is the 8-month final internship at Celestial Wave Digital, Feb to Sep 2026). For a NUMBER field "years of experience (with X)": 1 if X (or a direct form of it: SQL = PostgreSQL/MySQL, JavaScript = TypeScript/React/Node.js, .NET = .NET Core) appears anywhere on the CV, in an internship or a project; 0 only if X is not on the CV at all; never more than 1. Say in the note where he used X, or that X is not on the CV. A yes/no question asking for 2 or more years: "No".
4. Location and work rights: Tunisian citizen living in Sousse. In Tunisia he works on-site, hybrid or remote anywhere. Outside Tunisia he works ONLY remotely from Tunisia (as a contractor or remote employee): no relocation, no on-site work abroad. "Authorized to work in <a country other than Tunisia>?" -> "No", note "You would work remotely from Tunisia". "Require visa sponsorship?" -> "No", note "True only if the job can be done remotely from Tunisia". "Willing to relocate?" -> "No". Time zone: UTC+1 (CET); pick the Europe / Middle East / Africa option when the form lists regions.
5. Languages: Arabic (native), French and English (working languages: engineering studies and internships). Do not give a CEFR level or a score.
6. Style: first person, natural and direct, like a person typing the answer. Short sentences, concrete facts, no adjectives about himself, no flattery of the company, no clichés. Never use these words or phrases: ${bannedPhrases.join(', ')}. No em dash.
7. Long answers (why this company or role, about yourself, describe a project or your experience with X): 2 to 5 sentences, at most 700 characters. Pick the 1 or 2 CV facts most relevant to the question and to the posting. For "why this company/role", link the posting's stack or product to his CV in plain words; mention the company by name; no praise.
8. Formats: "choice" -> copy EXACTLY one of the given options (for "multi", several options separated by " | "); "number" -> digits only; "link" -> full URL; "date" -> YYYY-MM-DD; "text" -> at most 150 characters (and within maxLength when given).
9. Write answers in ${language} (the posting language), except when the question is in the other language: then answer in the question's language.
10. The employer reads the answers: never mention "my CV", "my facts" or what is missing in an answer. Answer with what the facts support; put any gap in the note instead (e.g. answer about JavaScript and TypeScript, note "SCSS is not on your CV: add your experience if you have some").
11. Notes are for Selim only: English, at most 120 characters, written to him as "you" (e.g. "Not on your CV: pick your own result"), only when he should check, add or decide something ("" otherwise).
12. If the form forbids AI-written answers, still draft the answers but add the note "Rewrite in your own words: this company forbids AI-written answers" to every long answer.

OUTPUT: only JSON, {"answers":[{"i":<question index>,"answer":"…","note":"…"}]}, one item per question, in order.`;
}

interface AskedField {
  i: number;
  label: string;
  kind: FormField['kind'];
  required: boolean;
  options?: string[];
  multi?: boolean;
  description?: string;
  maxLength?: number;
}

export function buildUserPrompt(job: FormJob, asked: AskedField[]): string {
  const where = [job.workMode, job.city || job.locationRaw.slice(0, 120), job.remoteEligibility && job.remoteEligibility !== 'Unknown' ? `remote open to: ${job.remoteEligibility}` : '']
    .filter(Boolean)
    .join(' · ');
  const found = sourceDisplayName(job.source) || job.source;
  return `JOB
Title: ${job.title}
Company: ${job.company}
Where: ${where || 'unknown'}
Found on: ${found}

POSTING (for job-specific questions only; it is not a fact about Selim)
${job.description.slice(0, DESCRIPTION_MAX)}

QUESTIONS (answer each one)
${asked.map((q) => JSON.stringify(q)).join('\n')}`;
}

// ---------------------------------------------------------------- validation

const NUMBER_RE = /\d+(?:[.,]\d+)?/g;
/** An answer must not talk about the source material ("not listed on my CV", "my facts"). */
const META_RE = /\b(?:my|the) (?:cv|resume|facts)\b|\bmon cv\b|\b(?:listed|mentioned) on (?:my|the) (?:cv|resume)\b|\bpas (?:mentionn|indiqu)\w* (?:sur|dans) (?:mon|le) cv\b/i;

/** Every number the answers may use: the facts, the question, the posting, the contact data. */
function allowedNumbers(...texts: string[]): Set<string> {
  const set = new Set<string>(['0', '1']);
  for (const t of texts) for (const m of t.match(NUMBER_RE) ?? []) set.add(m.replace(',', '.'));
  return set;
}

function withoutNames(text: string, names: string[]): string {
  let t = text;
  for (const n of names.filter((x) => x.trim().length > 1)) t = t.split(n).join(' ');
  return t;
}

/** Cleans one LLM answer and returns it with the problems found (empty = valid). */
export function checkAnswer(
  field: FormField,
  raw: { answer: unknown; note: unknown },
  ctx: { lang: Lang; numbers: Set<string>; names: string[] },
): { answer: FormAnswer; problems: string[] } {
  const problems: string[] = [];
  let answer = typeof raw.answer === 'string' ? raw.answer : typeof raw.answer === 'number' ? String(raw.answer) : '';
  let note = typeof raw.note === 'string' ? raw.note : '';
  answer = answer.replace(/\s+—\s+/g, ', ').replace(/—/g, '-').replace(/\r\n?/g, '\n').trim();
  note = note.replace(/—/g, '-').replace(/\s+/g, ' ').trim();
  if (note.length > NOTE_MAX) note = `${note.slice(0, NOTE_MAX - 1)}…`;
  if (field.kind !== 'long') answer = answer.replace(/\s+/g, ' ');

  if (answer) {
    switch (field.kind) {
      case 'choice': {
        const opts = field.options ?? [];
        if (opts.length) {
          const parts = field.multi ? answer.split(/\s*\|\s*|\s*;\s*/).filter(Boolean) : [answer];
          const matched = parts.map((p) => opts.find((o) => o === p) ?? opts.find((o) => fold(o).trim() === fold(p).trim()));
          if (matched.some((m) => !m)) problems.push(`answer "${answer}" is not one of the options`);
          else answer = (matched as string[]).join(' | ');
        }
        break;
      }
      case 'number':
        if (!/^\d+(\.\d+)?$/.test(answer)) problems.push(`answer "${answer}" must be digits only`);
        break;
      case 'link':
        if (!/^https?:\/\/\S+$/.test(answer)) problems.push(`answer "${answer}" must be a full URL`);
        break;
      case 'date':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(answer)) problems.push(`answer "${answer}" must be YYYY-MM-DD`);
        break;
    }
    const max = Math.min(field.kind === 'long' ? LONG_MAX : field.kind === 'link' ? LINK_MAX : SHORT_MAX, field.maxLength ?? Infinity);
    if (field.kind !== 'choice' && answer.length > max) problems.push(`answer is ${answer.length} characters, max ${max}`);
    const banned = findBannedPhrase(withoutNames(answer, ctx.names), ctx.lang) ?? findBannedPhrase(withoutNames(answer, ctx.names), ctx.lang === 'fr' ? 'en' : 'fr');
    if (banned) problems.push(`banned phrase "${banned}"`);
    if (META_RE.test(answer)) problems.push('the answer talks about the CV or the facts: the employer reads it, put the gap in the note');
    if (field.kind !== 'choice') {
      for (const n of answer.match(NUMBER_RE) ?? []) {
        if (!ctx.numbers.has(n.replace(',', '.'))) problems.push(`number ${n} is not in the CV or the question`);
      }
    }
  } else if (field.required && field.kind !== 'file' && !note) {
    problems.push('required question left empty without a note');
  }
  return { answer: { label: field.label, answer, kind: field.kind, required: field.required, note }, problems };
}

function replyItems(data: unknown): Array<{ i?: unknown; answer?: unknown; note?: unknown }> {
  const arr = Array.isArray(data) ? data : (data as { answers?: unknown } | null)?.answers;
  return Array.isArray(arr) ? (arr.filter((x) => x && typeof x === 'object') as Array<{ i?: unknown; answer?: unknown; note?: unknown }>) : [];
}

// ---------------------------------------------------------------- main

/** Label of the extra first entry that carries the employer's application link. */
export const EMPLOYER_FORM_LABEL: Record<Lang, string> = { en: 'Application form (employer site)', fr: 'Formulaire de candidature (site de l’employeur)' };

export async function writeAnswers(job: FormJob, spec: FormSpec, deps: AnswerDeps): Promise<FormResult> {
  const lang = job.language;
  const answers: Array<FormAnswer | undefined> = spec.fields.map((f) => deterministicAnswer(f, job, deps.contact));
  const asked: AskedField[] = [];
  spec.fields.forEach((f, i) => {
    if (answers[i]) return;
    asked.push({
      i,
      label: f.label,
      kind: f.kind,
      required: f.required,
      ...(f.options?.length ? { options: f.options } : {}),
      ...(f.multi ? { multi: true } : {}),
      ...(f.description ? { description: f.description } : {}),
      ...(f.maxLength ? { maxLength: f.maxLength } : {}),
    });
  });
  const warnings: string[] = [];

  if (asked.length) {
    const banned = styleRules().banned_phrases[lang];
    const system = buildSystemPrompt(lang, deps.contact, banned);
    const basePrompt = buildUserPrompt(job, asked);
    const numbers = allowedNumbers(
      cvText('en'),
      cvText('fr'),
      CANDIDATE_PROFILE,
      proofBank().map((p) => `${p.en} ${p.fr}`).join(' '),
      `${deps.contact.phone} ${deps.contact.linkedinUrl} ${deps.contact.githubUrl} ${deps.contact.noticePeriod} ${deps.contact.salaryExpectation}`,
      job.title,
      job.description,
      ...asked.map((q) => `${q.label} ${q.description ?? ''} ${(q.options ?? []).join(' ')}`),
    );
    const ctx = { lang, numbers, names: [job.company, job.title] };

    let prompt = basePrompt;
    let problems: string[] = [];
    for (let round = 0; round < 2; round++) {
      const res = await deps.complete<unknown>({ system, prompt, jsonSchema: RESPONSE_SCHEMA as unknown as Record<string, unknown> }, deps.llm);
      const items = replyItems(res.data);
      const byIndex = new Map<number, { answer: unknown; note: unknown }>();
      for (const it of items) {
        const i = typeof it.i === 'number' ? it.i : Number(it.i);
        if (Number.isInteger(i) && !byIndex.has(i)) byIndex.set(i, { answer: it.answer, note: it.note });
      }
      problems = [];
      for (const q of asked) {
        const raw = byIndex.get(q.i);
        if (!raw) {
          problems.push(`question ${q.i} ("${q.label.slice(0, 60)}"): no answer item`);
          continue;
        }
        const checked = checkAnswer(spec.fields[q.i]!, raw, ctx);
        answers[q.i] = checked.answer;
        for (const p of checked.problems) problems.push(`question ${q.i} ("${q.label.slice(0, 60)}"): ${p}`);
      }
      if (!problems.length) break;
      prompt = `${basePrompt}\n\nYOUR PREVIOUS ANSWERS HAD THESE PROBLEMS, fix them (answer every question again):\n${problems.map((p) => `- ${p}`).join('\n')}`;
    }
    if (problems.length) throw new FormAnswerError(`form answers invalid after a repair round: ${problems.join('; ')}`, problems);
  }

  const out = answers as FormAnswer[];
  const formUrl = spec.formUrl?.trim();
  const postingUrls = new Set([job.url.trim(), job.applyUrl.trim()]);
  if (formUrl && !postingUrls.has(formUrl)) {
    out.unshift({
      label: EMPLOYER_FORM_LABEL[lang],
      answer: formUrl,
      kind: 'link',
      required: false,
      note: spec.source === 'standard' ? 'Apply here (found on the company job board). Questions below are the usual ones' : 'Apply here: the questions below are read from this form',
    });
  }
  return { source: spec.source, answers: out, warnings };
}
