import { load } from 'cheerio';
import { decodeHTML } from 'entities';

/** "Functional &#38; System" -> "Functional & System" (some sources send HTML-encoded titles/company names). */
export function decodeEntities(s: string): string {
  return s.includes('&') ? decodeHTML(s) : s;
}

/** Google Sheets cell limit is 50,000 characters; keep a margin. */
export const CELL_MAX = 49_000;

/** HTML -> readable plain text (paragraphs and list items kept on their own lines). */
export function htmlToText(html: string): string {
  if (!html) return '';
  const marked = html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol|section|article)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ');
  const text = load(`<body>${marked}</body>`)('body').text();
  return text
    .replace(/ /g, ' ')
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Lowercase, accents removed: "Développeur" -> "developpeur". */
export function fold(s: string | null | undefined): string {
  // APIs send null for empty fields (JSearch job_employment_type): treated as ''
  return (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whole-word matcher (accent- and case-insensitive): "intern" matches "Intern" and "intern," but not "International".
 * Plurals count as the same word: "développeur" also matches "Développeurs", "engineer" matches "Engineers".
 * Returns the first matching term, or undefined.
 */
export function termMatcher(terms: readonly string[]): (text: string) => string | undefined {
  const compiled = terms
    .map((t) => fold(t.trim()))
    .filter(Boolean)
    .map((t) => ({ term: t, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(t)}(?:e?s)?(?![\\p{L}\\p{N}])`, 'u') }));
  return (text: string) => {
    const f = fold(text);
    return compiled.find((c) => c.re.test(f))?.term;
  };
}
