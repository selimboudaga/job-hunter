/**
 * Most kits come from job boards that hide the employer's apply link (login wall, JavaScript, bot check). Many employers
 * publish the same posting on a public ATS job board (Greenhouse, Lever, Ashby, Workable, SmartRecruiters), whose JSON
 * APIs are meant to be read. This finds the posting there by company slug + title, then the caller checks that the
 * posting text matches the kit before trusting it.
 */
import { fold } from '../lib/text.js';
import { detectAts, type AtsRef } from './detect.js';
import type { FormFetcher } from './fetch.js';

export interface Discovered {
  ref: AtsRef;
  url: string; // public posting / apply page
  title: string;
  /** titleScore of the match (3 = same title). */
  score: number;
  /** Posting text from the board listing, when it gives one (Lever, Ashby). */
  text?: string;
}

const COMPANY_NOISE = /\b(inc|ltd|limited|llc|gmbh|sa|sarl|sas|sp z o o|bv|ag|plc|co|corp|corporation|group|groupe|technologies|international)\b\.?/g;

/** "Fluence International, Inc." -> ['fluence'], "Ethereum Community Fund" -> ['ethereumcommunityfund', 'ethereum-community-fund', 'ethereum']. */
export function companySlugs(company: string): string[] {
  const words = fold(company).replace(/[’'`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(COMPANY_NOISE, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [words.join(''), words.join('-')];
  if (words.length >= 2 && words[0]!.length >= 5) out.push(words[0]!);
  return [...new Set(out)];
}

const SENIORITY = /\b(senior|sr|staff|principal|lead|head|director|manager|iii|iv)\b/;
const normTitle = (t: string) => fold(t).replace(/[^a-z0-9]+/g, ' ').trim();
const withoutParens = (t: string) => normTitle(t.replace(/\([^)]*\)/g, ' ').replace(/\s[-–|]\s.*$/, ''));

/** 3 = same title, 2 = same once "(Remote)" / " - Location" parts are dropped, 1 = contains it (no extra seniority), 0 = no. */
export function titleScore(want: string, got: string): number {
  const w = normTitle(want);
  const g = normTitle(got);
  if (!w || !g) return 0;
  if (w === g) return 3;
  if (withoutParens(want) === withoutParens(got)) return 2;
  if (g.includes(w) && !SENIORITY.test(g.replace(w, ' ')) && w.split(' ').length >= 2) return 1;
  return 0;
}

const STOP = new Set(
  'about above after again against because before being below between could during every their there these those through under until where which while would should other within without across including experience'.split(' '),
);

function distinctWords(text: string): Set<string> {
  return new Set((fold(text).match(/[a-z][a-z0-9+#.-]{5,}/g) ?? []).filter((w) => !STOP.has(w)));
}

/**
 * Share of the kit's distinctive words found in the ATS posting (0..1). undefined when the kit text is too short to judge.
 * Job boards copy the employer's text, so the same posting scores high (> 0.6); another job of the company scores low.
 */
export function textOverlap(kitText: string, atsText: string): number | undefined {
  const k = distinctWords(kitText.slice(0, 5000));
  if (k.size < 15) return undefined;
  const a = distinctWords(atsText);
  let hit = 0;
  for (const w of k) if (a.has(w)) hit++;
  return hit / k.size;
}

export const MIN_OVERLAP = 0.35;

interface Listing {
  title: string;
  url: string;
  ref?: AtsRef;
  text?: string;
}

type Board = (slug: string, f: FormFetcher) => Promise<Listing[] | undefined>;

const BOARDS: Array<[string, Board]> = [
  [
    'greenhouse',
    async (slug, f) => {
      const d = await f.json<{ jobs?: Array<{ id?: number; title?: string; absolute_url?: string }> }>(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`);
      return d?.jobs?.map((j) => ({ title: j.title ?? '', url: j.absolute_url ?? '', ref: { ats: 'greenhouse', board: slug, id: String(j.id ?? '') } }));
    },
  ],
  [
    'lever',
    async (slug, f) => {
      const d = await f.json<Array<{ id?: string; text?: string; hostedUrl?: string; descriptionPlain?: string }>>(`https://api.lever.co/v0/postings/${slug}?mode=json`);
      return Array.isArray(d) ? d.map((j) => ({ title: j.text ?? '', url: j.hostedUrl ?? '', ref: { ats: 'lever', company: slug, id: j.id ?? '' }, text: j.descriptionPlain })) : undefined;
    },
  ],
  [
    'ashby',
    async (slug, f) => {
      const d = await f.json<{ jobs?: Array<{ title?: string; jobUrl?: string; descriptionPlain?: string }> }>(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
      return d?.jobs?.map((j) => ({ title: j.title ?? '', url: j.jobUrl ?? '', text: j.descriptionPlain }));
    },
  ],
  [
    'workable',
    async (slug, f) => {
      const d = await f.json<{ jobs?: Array<{ title?: string; url?: string; shortcode?: string }> }>(`https://apply.workable.com/api/v1/widget/accounts/${slug}`);
      return d?.jobs?.map((j) => {
        const code = j.shortcode ?? (j.url ? (detectAts(j.url) as { shortcode?: string } | undefined)?.shortcode : undefined) ?? '';
        return { title: j.title ?? '', url: j.url ?? '', ref: { ats: 'workable', account: slug, shortcode: code } };
      });
    },
  ],
  [
    'smartrecruiters',
    async (slug, f) => {
      const d = await f.json<{ content?: Array<{ id?: string; name?: string }> }>(`https://api.smartrecruiters.com/v1/companies/${slug}/postings`);
      return d?.content?.map((j) => ({ title: j.name ?? '', url: `https://jobs.smartrecruiters.com/${slug}/${j.id ?? ''}`, ref: { ats: 'smartrecruiters', company: slug, id: j.id ?? '' } }));
    },
  ],
];

/**
 * Finds the company's posting with this title on a public ATS board. Best title match wins (ties: shortest title).
 * Network errors on one board are ignored (the next board is tried).
 */
export async function discoverPosting(company: string, title: string, f: FormFetcher): Promise<Discovered | undefined> {
  let best: { score: number; l: Listing } | undefined;
  for (const slug of companySlugs(company)) {
    for (const [, board] of BOARDS) {
      let listings: Listing[] | undefined;
      try {
        listings = await board(slug, f);
      } catch {
        continue;
      }
      for (const l of listings ?? []) {
        const score = titleScore(title, l.title);
        if (score === 0 || !l.url) continue;
        if (!best || score > best.score || (score === best.score && l.title.length < best.l.title.length)) best = { score, l };
      }
      if (best && best.score >= 2) break;
    }
    if (best && best.score >= 2) break;
  }
  if (!best) return undefined;
  const ref = best.l.ref ?? detectAts(best.l.url);
  if (!ref) return undefined;
  return { ref, url: best.l.url, title: best.l.title, score: best.score, ...(best.l.text ? { text: best.l.text } : {}) };
}
