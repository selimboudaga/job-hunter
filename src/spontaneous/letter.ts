/**
 * Spontaneous application email: templates/spontaneous.{en,fr}.md filled by CODE only (no AI).
 * The text is fixed (every fact in it comes from the CV); code fills only: company (contacts tab),
 * headline / availability (style_rules.json code_values), phone / linkedin_url (config tab).
 * Selim's rule (2026-12-04): short, no city or "based in". Bad data never throws: it shows up in `checks`
 * and the caller does not create the draft.
 */
import { readFileSync } from 'node:fs';
import { fill, splitSubject } from '../letters/build.js';
import type { Contact, Lang } from '../letters/types.js';
import { findBannedPhrase, styleRules, type StyleRules } from '../scoring/validate.js';

const TEMPLATES_DIR = new URL('../../templates/', import.meta.url);
let cache: Record<Lang, string> | undefined;

function templates(): Record<Lang, string> {
  if (!cache) {
    const read = (name: string): string => readFileSync(new URL(name, TEMPLATES_DIR), 'utf8').replace(/\r\n?/g, '\n');
    cache = { en: read('spontaneous.en.md'), fr: read('spontaneous.fr.md') };
  }
  return cache;
}

interface CodeValues {
  headline: Record<Lang, string>;
  availability: Record<Lang, string>;
}

const oneLine = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const PLACEHOLDER_RE = /\{\{|\}\}/;
/** Selim does not want his city in these emails. */
const LOCATION_RE = /\bSousse\b|\bMonastir\b|based in|basé à/i;

export interface SpontaneousEmail {
  lang: Lang;
  subject: string;
  body: string;
  /** Failed checks; empty = ready (the draft is only created when this is empty). */
  checks: string[];
}

export function buildSpontaneousEmail(input: { company: string; lang: Lang; contact: Contact }): SpontaneousEmail {
  const lang: Lang = input.lang === 'en' ? 'en' : 'fr';
  const cv = (styleRules() as StyleRules & { code_values: CodeValues }).code_values;
  const company = oneLine(input.company);
  const checks: string[] = [];

  const vars: Record<string, string> = {
    company,
    headline: cv.headline[lang],
    availability: cv.availability[lang],
    phone: oneLine(input.contact.phone),
    linkedin_url: oneLine(input.contact.linkedinUrl),
  };
  const { subject, body } = splitSubject(fill(templates()[lang], vars));

  if (!company) checks.push('company is empty');
  if (!vars.phone) checks.push('contact phone is empty');
  if (!vars.linkedin_url) checks.push('contact LinkedIn URL is empty');
  if (PLACEHOLDER_RE.test(subject) || PLACEHOLDER_RE.test(body)) checks.push('unfilled placeholder left');
  if (company && !body.toLowerCase().includes(company.toLowerCase())) checks.push('company missing from the body');
  // the company name is not Selim's wording ("Dynamic Labs", "Sousse Soft" are fine)
  const own = (t: string) => (company ? t.split(company).join(' ') : t);
  const banned = findBannedPhrase(own(subject), lang) ?? findBannedPhrase(own(body), lang);
  if (banned) checks.push(`banned phrase "${banned}"`);
  if (LOCATION_RE.test(own(subject) + own(body))) checks.push('location mentioned');
  if (!subject) checks.push('empty subject');
  return { lang, subject, body, checks };
}
