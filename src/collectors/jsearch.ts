import { parseDate } from '../lib/time.js';
import type { CollectContext, Collector, RawJob } from './types.js';

/**
 * JSearch (RapidAPI): Google for Jobs results, i.e. LinkedIn, Indeed, Glassdoor, Bayt, Jooble… by country.
 * Free plan = 200 searches/month (hard limit), so each run spends `jsearch_requests_per_run` searches, rotating
 * through `jsearch_searches` ("query @ country-code", or "@ remote"). Each search returns up to 10 jobs from the
 * past week, so every search in the list is repeated well within that window. Never retried: a retry costs quota.
 */
const ENDPOINT = 'https://jsearch.p.rapidapi.com/search-v2';
const HOST = 'jsearch.p.rapidapi.com';
const LOW_QUOTA = 20;
const RUN_SLOT_MS = 6 * 3600 * 1000; // the 4 daily runs fall in 4 different 6-hour slots

interface JSearchJob {
  job_id: string;
  job_title: string;
  employer_name: string;
  job_publisher?: string;
  job_employment_type?: string;
  job_apply_link?: string;
  job_google_link?: string;
  job_description?: string;
  job_is_remote?: boolean;
  job_posted_at_datetime_utc?: string;
  job_posted_at_timestamp?: number;
  job_city?: string;
  job_state?: string;
  job_country?: string;
  job_min_salary?: number | null;
  job_max_salary?: number | null;
  job_salary_period?: string | null;
  job_salary_string?: string | null;
}

export interface Search {
  query: string;
  country?: string; // ISO code; undefined = remote search
}

/** "junior full stack developer @ ae" -> { query, country: 'ae' }; "... @ remote" -> remote search. */
export function parseSearch(entry: string): Search | undefined {
  const [query, where] = entry.split('@').map((s) => s.trim());
  if (!query) return undefined;
  const w = (where ?? '').toLowerCase();
  return w && w !== 'remote' ? { query, country: w } : { query };
}

/** Which searches this run uses: rotates through the list, one 6-hour slot at a time. */
export function pickSearches(all: Search[], perRun: number, now: Date): Search[] {
  if (all.length === 0 || perRun <= 0) return [];
  const slot = Math.floor(now.getTime() / RUN_SLOT_MS);
  const count = Math.min(perRun, all.length);
  return Array.from({ length: count }, (_, i) => all[(slot * count + i) % all.length]!);
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
function countryName(code?: string): string {
  if (!code) return '';
  try {
    return regionNames.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

function salary(j: JSearchJob): string | undefined {
  if (j.job_salary_string) return j.job_salary_string;
  if (!j.job_min_salary && !j.job_max_salary) return undefined;
  const range = [j.job_min_salary, j.job_max_salary].filter(Boolean).map((n) => n!.toLocaleString('en')).join('–');
  return `${range}${j.job_salary_period ? `/${j.job_salary_period.toLowerCase()}` : ''}`;
}

async function search(s: Search, key: string, ctx: CollectContext): Promise<JSearchJob[]> {
  // 'month' + no language filter for country searches: 'week' + language=en returned 1 job instead of 10 for Tunisia
  // (2026-12-01 probe; most Tunisian postings are in French). Repeats across runs are removed by dedupe.
  const params = new URLSearchParams({ query: s.query, page: '1', num_pages: '1', date_posted: 'month' });
  if (s.country) params.set('country', s.country);
  else {
    params.set('work_from_home', 'true');
    params.set('language', 'en');
  }
  const res = await fetch(`${ENDPOINT}?${params}`, {
    headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': HOST },
    signal: AbortSignal.timeout(60_000),
  });
  const remaining = Number(res.headers.get('x-ratelimit-requests-remaining'));
  if (Number.isFinite(remaining) && remaining < LOW_QUOTA) ctx.warn(`JSearch quota low: ${remaining} searches left this month`);
  const body = (await res.json().catch(() => ({}))) as { data?: { jobs?: JSearchJob[] }; message?: string };
  if (!res.ok) throw new Error(`JSearch HTTP ${res.status}: ${body.message ?? 'no message'} (search "${s.query}"${s.country ? ` @ ${s.country}` : ''})`);
  return body.data?.jobs ?? [];
}

export const jsearch: Collector = {
  source: 'JSearch',
  costly: true,
  enabled: () => Boolean(process.env.RAPIDAPI_KEY?.trim()),
  async collect(ctx) {
    const key = process.env.RAPIDAPI_KEY!.trim();
    const all = ctx.cfg.list('jsearch_searches').map(parseSearch).filter((s): s is Search => Boolean(s));
    const out: RawJob[] = [];
    for (const s of pickSearches(all, ctx.cfg.number('jsearch_requests_per_run'), ctx.now)) {
      for (const j of await search(s, key, ctx)) {
        if (!j.job_id || !j.job_title || !j.employer_name) continue;
        out.push({
          source: 'JSearch',
          sourceJobId: j.job_id,
          url: j.job_apply_link || j.job_google_link || '',
          title: j.job_title,
          company: j.employer_name,
          location: [j.job_city, j.job_state, countryName(j.job_country)].filter(Boolean).join(', '),
          remote: j.job_is_remote === true ? true : undefined,
          postedAt: parseDate(j.job_posted_at_datetime_utc) ?? parseDate(j.job_posted_at_timestamp),
          salary: salary(j),
          descriptionHtml: (j.job_description ?? '').replace(/\n/g, '<br>'),
          employmentType: j.job_employment_type,
        });
      }
    }
    return out;
  },
};
