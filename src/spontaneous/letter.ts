/**
 * Spontaneous application email: templates/spontaneous.{en,fr}.md filled by CODE only (no AI, no claim written here).
 * Variables: company (contacts tab), headline / location_line / opening_stack / availability (style_rules.json
 * code_values, same values as the job emails), proof_1 (fixed approved proof from proof_bank.json), phone / linkedin_url
 * (config tab). Bad data never throws: it shows up in `checks` and the caller does not create the draft.
 */
import { readFileSync } from 'node:fs';
import { fill, locationLine, splitSubject } from '../letters/build.js';
import type { Contact, Lang } from '../letters/types.js';
import { findBannedPhrase, proofBank, styleRules, type StyleRules } from '../scoring/validate.js';

/** proof_bank id used in every spontaneous email (type internship_final: continues "During my final-year internship…"). */
export const SPONTANEOUS_PROOF_ID = 'winourent_saas';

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
  opening_stack: Record<Lang, string>;
}

const oneLine = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const PLACEHOLDER_RE = /\{\{|\}\}/;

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
  const proof = proofBank().find((p) => p.id === SPONTANEOUS_PROOF_ID);
  const checks: string[] = [];
  if (!proof) checks.push(`proof ${SPONTANEOUS_PROOF_ID} is not in proof_bank`);
  else if (proof.type !== 'internship_final') checks.push(`proof ${SPONTANEOUS_PROOF_ID} has type ${proof.type}, expected internship_final`);

  const vars: Record<string, string> = {
    company,
    headline: cv.headline[lang],
    location_line: locationLine('On-site', lang), // Tunisian companies: "based in Sousse" / "basé à Sousse"
    opening_stack: cv.opening_stack[lang],
    availability: cv.availability[lang],
    proof_1: proof?.[lang] ?? '',
    phone: oneLine(input.contact.phone),
    linkedin_url: oneLine(input.contact.linkedinUrl),
  };
  const { subject, body } = splitSubject(fill(templates()[lang], vars));

  if (!company) checks.push('company is empty');
  if (!vars.phone) checks.push('contact phone is empty');
  if (!vars.linkedin_url) checks.push('contact LinkedIn URL is empty');
  if (PLACEHOLDER_RE.test(subject) || PLACEHOLDER_RE.test(body)) checks.push('unfilled placeholder left');
  if (company && !body.toLowerCase().includes(company.toLowerCase())) checks.push('company missing from the body');
  // the company name is not Selim's wording ("Dynamic Labs" is fine)
  const own = (t: string) => (company ? t.split(company).join(' ') : t);
  const banned = findBannedPhrase(own(subject), lang) ?? findBannedPhrase(own(body), lang);
  if (banned) checks.push(`banned phrase "${banned}"`);
  if (!subject) checks.push('empty subject');
  return { lang, subject, body, checks };
}
