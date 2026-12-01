/**
 * Raw posting title -> the title written in "Application for the {{job_title}} position" / "Candidature au poste de {{job_title}}".
 *
 * Rule (applied in this order; language-agnostic because Tunisian postings mix FR and EN titles, `lang` is kept for the API):
 *  1. Everything after the first "|" is dropped ("… | La Manouba", "… | Cité El Ghazala").
 *  2. Gender markers are removed: (H/F), (F/H), (H/F/X), (m/f/d), (m/w/d), (w/m/d), (f/m/d), (m/f/x), (all genders), (gn),
 *     with or without parentheses/spaces. A gender marker ends the title proper: when it is followed by a separator
 *     (– — - : , |) the rest is a tagline and is dropped ("IA (H/F) – avant-vente IA" -> "IA").
 *  3. Parenthesised groups that are noise are removed: "(Remote)", "(Hybride)", "(Remote Eligible)", "(CDI)", "(Sousse)",
 *     "(0-2 ans)". Technical ones stay: "(.NET)", "(NestJS)".
 *  4. " – " / " — " / " - " suffixes are dropped one by one when they look like noise: gender marker, salary/currency
 *     (DT, TND, €, $, /mois, salary), working hours (10h–19h), "débutant", remote/télétravail/hybride/on-site, contract type
 *     (CDI, CDD, SIVP, full-time, freelance), a Tunisian/known city or country, a comma-separated list (tech stack),
 *     or years of experience ("2 à 3 ans d'expérience", "3+ years"). Any other suffix is kept ("Full Stack Engineer – Payments").
 *     The first segment is always kept.
 *  5. A trailing " à <City>" (capitalised) or " in/at/en <known city>" is dropped.
 *  6. French inclusive endings -> masculine: (se), (euse), (e), (ne), .se, ·se, ·e, -se, -ne… ("Développeur·se" -> "Développeur").
 *  7. A leading article (des / un / une / d'un / d'une / plusieurs) is dropped and the first word made singular masculine
 *     ("des Développeurs Web" -> "Développeur Web").
 *  8. Em dashes become en dashes (the em dash is a banned character in letters), whitespace is collapsed, stray punctuation
 *     is trimmed at both ends. Never returns '' for a non-empty raw title (fallback: the raw title without gender markers).
 */
import { fold, termMatcher } from '../lib/text.js';
import type { Lang } from './types.js';

const GENDER_CORE =
  String.raw`(?:h\s*\/\s*f|f\s*\/\s*h|m\s*\/\s*[fw]|[fw]\s*\/\s*m)(?:\s*\/\s*(?:[dx]|div(?:ers)?))?`;
/** Parenthesised marker: (H/F), (m/w/d), (all genders), (gn)… */
const GENDER_PAREN = new RegExp(String.raw`\(\s*(?:${GENDER_CORE}|all\s+genders?|gn)\s*\)`, 'iu');
/** Bare marker: "Développeur H/F". */
const GENDER_BARE = new RegExp(String.raw`(?<![\p{L}\p{N}\/])${GENDER_CORE}(?![\p{L}\p{N}\/])`, 'iu');
const GENDER_ANY = new RegExp(`${GENDER_PAREN.source}|${GENDER_BARE.source}`, 'iu');
const GENDER_ANY_G = new RegExp(GENDER_ANY.source, 'giu');

/** Separator that starts a tagline after a gender marker. */
const TAGLINE_START = /^\s*[–—\-|:,]/u;
/** " – " / " — " / " - " between title segments (an unspaced "10h–19h" or "Back-end" is not split). */
const DASH_SEP = /\s+[–—-]\s+/u;

const CITIES = [
  // Tunisia
  'tunisie', 'tunisia', 'sousse', 'monastir', 'tunis', 'grand tunis', 'ariana', 'ben arous', 'manouba', 'la manouba', 'lac',
  'les berges du lac', 'sfax', 'nabeul', 'hammamet', 'bizerte', 'mahdia', 'kairouan', 'gabes', 'la marsa', 'charguia',
  'el ghazala', 'cite el ghazala', 'ain zaghouan', 'technopole', 'msaken', 'kalaa kebira', 'hammam sousse', 'megrine',
  'sahloul', 'enfidha', 'gafsa', 'beja', 'jendouba', 'medenine', 'djerba', 'zarzis', 'tozeur', 'sidi bouzid',
  // frequent abroad
  'algerie', 'algeria', 'alger', 'algiers', 'oran', 'maroc', 'morocco', 'casablanca', 'rabat', 'france', 'paris', 'lyon',
  'london', 'berlin', 'dubai', 'riyadh', 'doha', 'europe', 'emea', 'mena', 'worldwide', 'anywhere',
];
const IS_CITY = termMatcher(CITIES);

const NOISE_TERMS = termMatcher([
  'debutant', 'debutants', 'debutant accepte', 'debutants acceptes', 'jeune diplome', 'jeunes diplomes',
  'remote', 'full remote', 'fully remote', 'remote eligible', 'teletravail', 'hybride', 'hybrid', 'on-site', 'onsite',
  'on site', 'sur site', 'presentiel', 'a distance', 'cdi', 'cdd', 'sivp', 'karama', 'temps plein', 'temps partiel',
  'full-time', 'full time', 'part-time', 'part time', 'freelance', 'contract', 'contrat', 'urgent', 'salaire', 'salary',
  'remuneration', 'horaire', 'horaires',
]);

const SALARY = /\d[\d\s.,]*\s*(?:k\b|dt\b|tnd\b|dinars?\b|eur\b|euros?\b|usd\b|€|\$|£)|[€$£]\s*\d|\/\s*(?:mois|month|an|year|h)\b|\b(?:par|per)\s+(?:mois|month|an|year|hour|heure)\b/u;
const HOURS = /(?<![\p{L}\p{N}])\d{1,2}\s*h(?:\s*\d{2})?(?![\p{L}])/u;
const YEARS = /\d+\s*(?:\+|a|à|-|–|to)?\s*\d*\s*\+?\s*(?:ans?|annees?|years?|yrs?)(?![\p{L}])/u;

/** A title segment (dash suffix or parenthesised group) that carries no role information. */
export function isNoiseSegment(segment: string, commaListIsNoise: boolean): boolean {
  const s = segment.trim();
  if (!s) return true;
  const f = fold(s);
  if (GENDER_ANY.test(s)) return true;
  if (SALARY.test(f) || HOURS.test(f) || YEARS.test(f)) return true;
  if (NOISE_TERMS(f) || IS_CITY(f)) return true;
  if (/\b100\s*%/.test(f)) return true;
  if (commaListIsNoise && s.includes(',')) return true;
  return false;
}

const collapse = (s: string): string => s.replace(/[  \t\r\n]/g, ' ').replace(/\s+/g, ' ').trim();

/** Trim separators/punctuation at both ends; dots are kept (".NET Developer", "Node.JS"), as are closing parentheses. */
function trimEnds(s: string): string {
  return s.replace(/^[\s\-–—|:,;/·•*!]+/u, '').replace(/[\s\-–—|:,;/·•*!(]+$/u, '');
}

/** Masculine singular of a French job noun: "Développeurs" -> "Développeur", "Développeuses" -> "Développeur". */
function singularMasculine(word: string): string {
  let w = word.replace(/euses?$/iu, (m) => (m[0] === 'E' ? 'EUR' : 'eur'));
  if (/[^s]s$/iu.test(w) && w.length > 3) w = w.slice(0, -1);
  return w;
}

export function cleanJobTitle(raw: string, lang: Lang): string {
  void lang; // rules are the same for both languages (see the header comment)
  const original = collapse(raw ?? '');
  if (!original) return '';
  let s = original;

  // 1. "| tail"
  const pipe = s.indexOf('|');
  if (pipe > 0 && /\p{L}/u.test(s.slice(0, pipe))) s = s.slice(0, pipe);

  // 2. gender markers (the first one followed by a separator ends the title)
  for (let guard = 0; guard < 5; guard++) {
    const m = GENDER_ANY.exec(s);
    if (!m) break;
    const before = s.slice(0, m.index);
    const after = s.slice(m.index + m[0].length);
    if (/\p{L}/u.test(before) && (TAGLINE_START.test(after) || after.trim() === '')) s = before;
    else s = `${before} ${after}`;
  }

  // 3. noisy parenthesised groups
  s = s.replace(/\s*\(([^()]*)\)/gu, (whole, inner: string) => (isNoiseSegment(inner, false) ? ' ' : whole));

  // 4. noisy dash suffixes
  const segments = s.split(DASH_SEP);
  s = [segments[0] ?? '', ...segments.slice(1).filter((seg) => !isNoiseSegment(seg, true))].join(' – ');

  // 5. trailing location
  s = collapse(s);
  s = s.replace(/\s+(?:basée?\s+)?(?:à|a)\s+\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*)*$/u, '');
  const tail = /\s+(?:in|at|en|au|sur)\s+([\p{L}'’ -]+)$/iu.exec(s);
  if (tail && IS_CITY(tail[1]!) && fold(tail[1]!).split(' ').length <= 3) s = s.slice(0, tail.index);

  // 6. French inclusive endings -> masculine
  s = s.replace(/(\p{L})\s?\((?:e|se|euse|ne|ère|ere|rice|trice|fe)\)/giu, '$1');
  s = s.replace(/(\p{L})[.·•\-](?:euse|se|e|ne|ère|rice|trice)(?![\p{L}\p{N}])/giu, '$1');

  // 7. leading article + plural/feminine first word
  const article = /^(?:recrutement\s+)?(?:d['’]\s*)?(?:des|un|une|deux|trois|plusieurs|\d+)\s+(\S+)/iu.exec(s);
  if (article) s = singularMasculine(article[1]!) + s.slice(article[0].length);

  // 8. finish
  s = trimEnds(collapse(s.replace(/—/g, '–').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')));
  if (s) return s;
  const fallback = trimEnds(collapse(original.replace(GENDER_ANY_G, ' ').replace(/—/g, '–')));
  return fallback || original;
}
