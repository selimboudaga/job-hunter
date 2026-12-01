import { createHash } from 'node:crypto';
import type { RawJob } from '../collectors/types.js';
import { decodeEntities, fold, htmlToText, termMatcher } from '../lib/text.js';
import { toTunisIso } from '../lib/time.js';
import type { JobLanguage, RemoteEligibility, RoleCategory, Seniority, WorkMode } from '../sheet/schema.js';

export interface NormalizedJob {
  raw: RawJob;
  title: string;
  company: string;
  companyKey: string;
  dedupeKey: string;
  locationRaw: string;
  city: string;
  workMode: WorkMode;
  remoteEligibility: RemoteEligibility | '';
  roleCategory: RoleCategory;
  seniority: Seniority;
  language: JobLanguage;
  postedAt: string;
  descriptionText: string;
  requiredYears?: number; // highest "N+ years of experience" found in the posting
}

// ---------------------------------------------------------------- company / dedupe keys

const LEGAL_SUFFIX = /\b(inc|llc|ltd|limited|gmbh|ag|sa|sas|sasu|sarl|suarl|bv|srl|spa|plc|corp|corporation|co)\b\.?/g;

/** "TRM Labs, Inc." -> "trmlabs" (same company across sources and spellings). */
export function companyKey(company: string): string {
  return fold(company).replace(LEGAL_SUFFIX, ' ').replace(/[^a-z0-9]/g, '');
}

function titleKey(title: string): string {
  return fold(title)
    .replace(/\((m\/w\/d|m\/f\/d|f\/m\/d|w\/m\/d|h\/f|f\/h|all genders?|remote|hybrid)\)/g, ' ')
    .replace(/\b(remote|100% remote|fully remote)\b/g, ' ')
    .replace(/[^a-z0-9+#]+/g, ' ')
    .trim();
}

export function dedupeKey(company: string, title: string, locationBucket: string): string {
  return createHash('sha1').update(`${companyKey(company)}|${titleKey(title)}|${fold(locationBucket)}`).digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------- location

const TN_CITIES = ['sousse', 'monastir', 'tunis', 'ariana', 'ben arous', 'manouba', 'lac', 'sfax', 'nabeul', 'hammamet', 'bizerte', 'mahdia', 'kairouan', 'gabes'];
const TN_CITY_MATCH = termMatcher(TN_CITIES);

const IS_WORLD = termMatcher(['anywhere', 'worldwide', 'world wide', 'global', 'globally', 'international', 'all countries', 'anywhere in the world', 'remote']);
const IS_TN = termMatcher(['tunisia', 'tunisie', 'africa', 'north africa', 'mena', 'maghreb', ...TN_CITIES]);
const IS_EMEA = termMatcher(['emea', 'cet', 'cest', 'european timezones', 'european time zones', 'european timezone', 'europe timezone', 'utc+1', 'utc+01', 'gmt+1', 'utc+0', 'utc+2', 'utc+3', 'gmt+0', 'gmt+2']);
const IS_EU = termMatcher([
  'europe', 'eu', 'eea', 'european union', 'uk', 'united kingdom', 'england', 'scotland', 'ireland', 'germany', 'deutschland', 'france',
  'spain', 'portugal', 'italy', 'netherlands', 'belgium', 'poland', 'sweden', 'norway', 'denmark', 'finland', 'austria', 'switzerland',
  'czechia', 'czech republic', 'romania', 'greece', 'hungary', 'bulgaria', 'croatia', 'estonia', 'latvia', 'lithuania', 'slovakia',
  'slovenia', 'luxembourg', 'malta', 'cyprus', 'iceland', 'berlin', 'munich', 'hamburg', 'paris', 'london', 'amsterdam',
]);
const IS_US = termMatcher(['us', 'usa', 'u.s.', 'u.s.a.', 'united states', 'america', 'north america', 'canada', 'us only', 'usa only']);
// Neighbouring countries: a job open to them is often open to Tunisia too (same time zone, same EOR providers)
const IS_MENA = termMatcher([
  'morocco', 'maroc', 'algeria', 'algerie', 'egypt', 'egypte', 'libya', 'mauritania', 'jordan', 'lebanon', 'liban', 'iraq',
  'saudi arabia', 'ksa', 'uae', 'united arab emirates', 'emirates', 'qatar', 'kuwait', 'bahrain', 'oman', 'middle east', 'gcc',
]);
const IS_OTHER_COUNTRY = termMatcher([
  'india', 'singapore', 'philippines', 'australia', 'new zealand', 'japan', 'china', 'hong kong', 'korea', 'south korea', 'taiwan',
  'vietnam', 'indonesia', 'malaysia', 'thailand', 'pakistan', 'bangladesh', 'sri lanka', 'nepal', 'brazil', 'argentina', 'mexico',
  'colombia', 'chile', 'peru', 'latam', 'latin america', 'south america', 'apac', 'asia', 'israel', 'turkey', 'ukraine', 'nigeria',
  'kenya', 'south africa', 'oceania',
]);

type Region = 'tn' | 'mena' | 'world' | 'emea' | 'eu' | 'us' | 'other' | 'unknown';

function classifyPart(part: string): Region {
  if (IS_TN(part)) return 'tn';
  if (IS_MENA(part)) return 'mena';
  if (IS_EMEA(part)) return 'emea';
  if (IS_EU(part)) return 'eu';
  if (IS_US(part)) return 'us';
  if (IS_OTHER_COUNTRY(part)) return 'other';
  if (IS_WORLD(part)) return 'world';
  return 'unknown';
}

/** Who may apply to a remote job, from the source's country list or the location text. */
export function remoteEligibility(location: string, allowedCountries?: string[]): RemoteEligibility {
  if (allowedCountries) {
    if (allowedCountries.length === 0) return 'Worldwide';
    const folded = allowedCountries.map(fold);
    if (folded.includes('tunisia')) return 'Tunisia';
    if (folded.some((c) => IS_MENA(c))) return 'MENA';
    if (folded.every((c) => IS_US(c))) return 'US-only';
    if (folded.every((c) => IS_EU(c))) return 'EU-only'; // same label as "Europe"/"UK" in location text
    return 'Restricted';
  }
  const parts = location
    .split(/[,;/|()]| or | and |&/i)
    .map((p) => p.replace(/\b(remote|only|based|hybrid)\b/gi, ' ').trim())
    .filter(Boolean);
  if (parts.length === 0) return 'Unknown'; // empty or just "Remote": often US-remote in practice, let the AI judge
  const regions = parts.map(classifyPart);
  if (regions.includes('tn')) return 'Tunisia';
  if (regions.includes('world')) return 'Worldwide';
  if (regions.includes('emea')) return 'EMEA';
  if (regions.includes('mena')) return 'MENA';
  if (regions.includes('eu')) return 'EU-only';
  if (regions.every((r) => r === 'us')) return 'US-only';
  if (regions.some((r) => r === 'us' || r === 'other')) return 'Restricted';
  return 'Unknown';
}

export function workMode(raw: Pick<RawJob, 'remote' | 'location'> & { title?: string }, description = ''): WorkMode {
  const loc = fold(raw.location);
  const title = fold(raw.title ?? '');
  if (/\bhybrid|hybride\b/.test(loc) || /\b(hybrid|hybride)\b/.test(title)) return 'Hybrid';
  if (raw.remote === true) return 'Remote';
  if (/\b(remote|teletravail|a distance|full remote|anywhere|worldwide)\b/.test(loc)) return 'Remote';
  // the title often says it when the location field does not: "100 % télétravail", "primarily remote"
  if (/\b(remote|teletravail|a distance|full remote)\b/.test(title)) return 'Remote';
  if (raw.remote === false) return /\bhybrid|hybride\b/.test(fold(description.slice(0, 3000))) ? 'Hybrid' : 'On-site';
  return 'On-site';
}

function city(location: string, mode: WorkMode): string {
  const tn = TN_CITY_MATCH(location);
  if (tn) return tn.replace(/\b\w/g, (c) => c.toUpperCase());
  if (mode === 'Remote') return '';
  return location.split(',')[0]?.trim() ?? '';
}

// ---------------------------------------------------------------- language, seniority, role

const STOPWORDS: Record<string, string[]> = {
  en: ['the', 'and', 'with', 'you', 'our', 'for', 'will', 'are', 'to', 'of', 'we', 'your', 'team', 'is', 'in'],
  fr: ['le', 'la', 'les', 'et', 'des', 'vous', 'nous', 'pour', 'une', 'avec', 'est', 'dans', 'sur', 'du', 'au'],
  de: ['und', 'die', 'der', 'das', 'mit', 'wir', 'sie', 'fur', 'ist', 'ein', 'eine', 'zu', 'auf', 'bei', 'den', 'von', 'im'],
  es: ['el', 'los', 'las', 'y', 'con', 'para', 'una', 'que', 'del', 'por', 'es', 'nuestro'],
  nl: ['het', 'een', 'van', 'wij', 'je', 'voor', 'met', 'zijn', 'jouw'],
  pt: ['voce', 'para', 'com', 'uma', 'nao', 'os', 'das', 'na'],
};

export function detectLanguage(text: string): JobLanguage {
  const words = fold(text.slice(0, 4000)).match(/\p{L}+/gu) ?? [];
  const counts = Object.fromEntries(Object.keys(STOPWORDS).map((l) => [l, 0])) as Record<string, number>;
  const lookup = new Map<string, string[]>();
  for (const [lang, list] of Object.entries(STOPWORDS)) for (const w of list) lookup.set(w, [...(lookup.get(w) ?? []), lang]);
  for (const w of words) for (const lang of lookup.get(w) ?? []) counts[lang] = (counts[lang] ?? 0) + 1;
  const [best, score] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? ['en', 0];
  if (score < 3) return 'en'; // too little text to tell
  return best === 'en' || best === 'fr' ? best : 'other';
}

const INTERN = termMatcher(['intern', 'internship', 'stage', 'stagiaire', 'pfe', 'alternance', 'alternant', 'apprenti', 'apprentice', 'working student', 'werkstudent', 'praktikum']);
// Only unambiguous words. "Lead", "manager", "architect" can be junior-friendly: left Unknown for the AI to judge.
const SENIOR = termMatcher(['senior', 'sr', 'sr.', 'staff', 'principal', 'head of', 'director']);
const JUNIOR = termMatcher(['junior', 'jr', 'jr.', 'graduate', 'entry level', 'entry-level', 'debutant', 'jeune diplome', 'new grad']);
const MID = termMatcher(['mid', 'mid-level', 'intermediate', 'confirme', 'midweight']);

export function seniority(title: string, hint = '', employmentType = ''): Seniority {
  if (INTERN(title) || INTERN(employmentType)) return 'Intern';
  if (SENIOR(title)) return 'Senior';
  if (JUNIOR(title)) return 'Junior';
  if (MID(title)) return 'Mid';
  const h = fold(hint);
  if (/intern/.test(h)) return 'Intern';
  if (/entry/.test(h)) return 'Entry';
  if (/junior/.test(h)) return 'Junior';
  if (/mid/.test(h)) return 'Mid';
  if (/senior|lead|executive|director/.test(h)) return 'Senior';
  return 'Unknown';
}

const FULL_STACK = termMatcher(['full stack', 'fullstack', 'full-stack']);
const AI = termMatcher(['ai', 'llm', 'genai', 'gen ai', 'ml', 'machine learning', 'generative', 'ia']);
const BACKEND = termMatcher(['backend', 'back-end', 'back end', 'node', 'node.js', 'nodejs', 'nestjs', 'api', 'server']);
const FRONTEND = termMatcher(['frontend', 'front-end', 'front end', 'react', 'vue', 'angular', 'next.js', 'ui']);

export function roleCategory(title: string): RoleCategory {
  if (FULL_STACK(title)) return 'Full-Stack';
  if (AI(title)) return 'AI/LLM';
  if (BACKEND(title)) return 'Backend';
  if (FRONTEND(title)) return 'Frontend';
  return 'Other';
}

/**
 * Highest "N(+) years of experience" requirement in the text (EN/FR), if any. For a range the MINIMUM counts:
 * "2 à 5 ans", "2-5 years", "2 to 5 years", "between 2 and 5 years" -> 2.
 */
export function requiredYears(text: string): number | undefined {
  const f = fold(text);
  const re = /(\d{1,2})\s*\+?\s*(?:(?:-|–|a|to|et|and)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?|ans|annees)\s+(?:of\s+|d['’]\s*)?(?:\w+\s+){0,2}?(?:experience|exp)\b/g;
  let max: number | undefined;
  for (const m of f.matchAll(re)) {
    const n = Number(m[1]);
    if (n > 0 && n < 30) max = Math.max(max ?? 0, n);
  }
  return max;
}

// ---------------------------------------------------------------- main

export function normalize(input: RawJob): NormalizedJob {
  const raw: RawJob = {
    ...input,
    title: decodeEntities(input.title).replace(/\s+/g, ' ').trim(),
    company: decodeEntities(input.company).replace(/\s+/g, ' ').trim(),
    location: decodeEntities(input.location).replace(/\s+/g, ' ').trim(),
  };
  const descriptionText = htmlToText(raw.descriptionHtml);
  const mode = workMode(raw, descriptionText);
  const cityName = city(raw.location, mode);
  return {
    raw,
    title: raw.title,
    company: raw.company,
    companyKey: companyKey(raw.company),
    dedupeKey: dedupeKey(raw.company, raw.title, mode === 'Remote' ? 'remote' : cityName || raw.location),
    locationRaw: raw.location,
    city: cityName,
    workMode: mode,
    remoteEligibility: mode === 'On-site' ? '' : remoteEligibility(raw.location, raw.allowedCountries),
    roleCategory: roleCategory(raw.title),
    seniority: seniority(raw.title, raw.seniorityHint, raw.employmentType),
    language: detectLanguage(`${raw.title}\n${descriptionText}`),
    postedAt: raw.postedAt ? toTunisIso(raw.postedAt) : '',
    descriptionText,
    requiredYears: raw.minYears ?? requiredYears(descriptionText),
  };
}
