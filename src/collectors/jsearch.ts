import { parseDate } from '../lib/time.js';
import type { CollectContext, Collector, RawJob } from './types.js';

/**
 * JSearch (RapidAPI): Google for Jobs results, i.e. LinkedIn, Indeed, Glassdoor, Bayt, Tanitjobs, Farojob… by country.
 * Free plan = 200 searches/month (hard limit). Budget: `jsearch_requests_per_day` searches a day (default 6, ~186 in a
 * 31-day month), split over the 4 scheduled runs (06:17 / 11:17 / 15:17 / 19:17 Tunis) as 2 / 1 / 2 / 1, rotating through
 * `jsearch_searches` in order, day after day (see pickSearches). Never retried: a retry costs quota.
 *
 * Search format: "query @ country-code" (Google Jobs of that country, e.g. tn) or "query @ remote" (remote jobs open to
 * Tunisia: the Tunisian index with work_from_home=true; "@ remote:gb" uses another country's index).
 * JSearch defaults `country` to "us": a search without a country only sees US jobs (the cause of the 0-result runs on
 * 2026-12-01/02, all on "@ remote" searches sent without a country).
 */
const ENDPOINT = 'https://jsearch.p.rapidapi.com/search-v2';
const HOST = 'jsearch.p.rapidapi.com';
const LOW_QUOTA = 20;
const REMOTE_COUNTRY = 'tn';
/** Already collected in full by our own Keejob collector: excluded so the 10 results per search are new jobs. */
const EXCLUDED_PUBLISHERS = 'Keejob';
const DAY_MS = 24 * 3600 * 1000;
const TUNIS_OFFSET_MS = 3600 * 1000; // UTC+1, no DST

interface JSearchJob {
  job_id: string;
  job_title: string;
  employer_name: string;
  job_publisher?: string;
  job_employment_type?: string | null;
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
  country: string; // ISO code of the Google Jobs index searched
  remote: boolean; // work_from_home=true (remote jobs only)
}

/** "développeur web Sousse @ tn" -> Tunisian index; "junior react developer @ remote" -> remote jobs open to Tunisia. */
export function parseSearch(entry: string): Search | undefined {
  const at = entry.lastIndexOf('@');
  const query = (at >= 0 ? entry.slice(0, at) : entry).trim();
  const where = (at >= 0 ? entry.slice(at + 1) : '').trim().toLowerCase();
  if (!query) return undefined;
  const remote = /^remote(?::([a-z]{2}))?$/.exec(where);
  if (remote) return { query, country: remote[1] ?? REMOTE_COUNTRY, remote: true };
  if (/^[a-z]{2}$/.test(where)) return { query, country: where, remote: false };
  return undefined; // no or unknown place: Google Jobs would fall back to the US index
}

/**
 * Run slot of a time, in Tunis time: the 4 scheduled runs are 06:17, 11:17, 15:17, 19:17. Each slot is wide enough for
 * GitHub's delays: 0 = 03:00–09:00, 1 = 09:00–13:00, 2 = 13:00–17:00, 3 = 17:00–03:00 (a run after midnight still
 * belongs to the previous day). Returns the day number too (days since 1970, shifted the same way).
 */
export function runSlot(now: Date): { day: number; slot: number } {
  const t = now.getTime() + TUNIS_OFFSET_MS - 3 * 3600 * 1000;
  const day = Math.floor(t / DAY_MS);
  const hour = (t - day * DAY_MS) / 3600_000; // hours since 03:00 Tunis
  const slot = hour < 6 ? 0 : hour < 10 ? 1 : hour < 14 ? 2 : 3;
  return { day, slot };
}

/** Daily budget split over the 4 slots; the remainder goes to slots 0, 2, 1 in that order (6 -> 2,1,2,1; 5 -> 2,1,1,1). */
export function perSlot(perDay: number): number[] {
  const n = Math.max(0, Math.floor(perDay));
  const base = Math.floor(n / 4);
  const extra = n % 4;
  const order = [0, 2, 1, 3];
  return [0, 1, 2, 3].map((s) => base + (order.indexOf(s) < extra ? 1 : 0));
}

/**
 * Which searches this run uses. Deterministic: day d, slot s starts at position d * perDay + (searches of the earlier
 * slots that day) and takes the next perSlot[s] searches of the list, wrapping around. Every search therefore runs once
 * every list.length / perDay days. The odd passes over the list use date_posted=week (newest jobs first), the even ones
 * month (catches what the top 10 missed). A manual run spends its slot's searches again (dedupe drops the repeats).
 */
export function pickSearches(all: Search[], perDay: number, now: Date): Array<Search & { datePosted: 'week' | 'month' }> {
  if (all.length === 0 || perDay <= 0) return [];
  const { day, slot } = runSlot(now);
  const split = perSlot(perDay);
  const count = Math.min(split[slot]!, all.length);
  const start = day * Math.floor(perDay) + split.slice(0, slot).reduce((a, b) => a + b, 0);
  return Array.from({ length: count }, (_, i) => {
    const pos = start + i;
    const pass = Math.floor(pos / all.length);
    return { ...all[pos % all.length]!, datePosted: pass % 2 === 0 ? 'month' : 'week' };
  });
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

/** Google Jobs gives Tunisian places in Arabic ("سوسة"); the filter, scorer and auto-send rules use Latin names. */
const TN_PLACES_AR: Record<string, string> = {
  'تونس': 'Tunis', 'سوسة': 'Sousse', 'حمام سوسة': 'Hammam Sousse', 'المنستير': 'Monastir', 'صفاقس': 'Sfax',
  'أريانة': 'Ariana', 'اريانة': 'Ariana', 'أريانه': 'Ariana', 'بن عروس': 'Ben Arous', 'منوبة': 'Manouba', 'نابل': 'Nabeul',
  'الحمامات': 'Hammamet', 'بنزرت': 'Bizerte', 'المهدية': 'Mahdia', 'القيروان': 'Kairouan', 'قابس': 'Gabès', 'قفصة': 'Gafsa',
  'مدنين': 'Medenine', 'باجة': 'Béja', 'جندوبة': 'Jendouba', 'زغوان': 'Zaghouan', 'القصرين': 'Kasserine', 'توزر': 'Tozeur',
  'قبلي': 'Kebili', 'سليانة': 'Siliana', 'سيدي بوزيد': 'Sidi Bouzid', 'الكاف': 'Le Kef', 'تطاوين': 'Tataouine', 'المرسى': 'La Marsa',
  'القلعة الكبرى': 'Kalaa Kebira, Sousse', 'القلعة الصغرى': 'Kalaa Seghira, Sousse', 'مساكن': 'Msaken, Sousse', 'أكودة': 'Akouda, Sousse',
  'سوسة الرياض': 'Sousse Riadh', 'سوسة المدينة': 'Sousse', 'المكنين': 'Moknine, Monastir', 'قصر هلال': 'Ksar Hellal, Monastir',
  'جمال': 'Jemmal, Monastir', 'الساحلين': 'Sahline, Monastir', 'رادس': 'Radès, Ben Arous', 'المنزه': 'El Menzah, Tunis',
};

export function latinPlace(part: string | undefined): string {
  const p = (part ?? '').trim().replace(/^(ولاية|معتمدية)\s+/, '');
  return TN_PLACES_AR[p] ?? (part ?? '').trim();
}

/** Tunisian job boards: their postings are in Tunisia even when Google Jobs gives no place. */
const TN_PUBLISHER = /tanitjobs|farojob|rapidjob|keejob|tunisietravail|emploitunisie|emploi\.nat\.tn|jobi\.tn/i;
const TN_CITY_IN_TITLE = /\b(Sousse|Monastir|Tunis|Sfax|Ariana|Ben Arous|Manouba|Nabeul|Hammamet|Bizerte|Mahdia|Kairouan|Gab[eè]s)\b/i;

/** Location of a posting with no place fields: the city named in its title on a Tunisian board, else "Tunisia". */
function fallbackLocation(j: JSearchJob): string {
  if (!TN_PUBLISHER.test(j.job_publisher ?? '')) return '';
  const city = TN_CITY_IN_TITLE.exec(j.job_title)?.[1];
  return city ? `${city}, Tunisia` : 'Tunisia';
}

function salary(j: JSearchJob): string | undefined {
  if (j.job_salary_string) return j.job_salary_string;
  if (!j.job_min_salary && !j.job_max_salary) return undefined;
  const range = [j.job_min_salary, j.job_max_salary].filter(Boolean).map((n) => n!.toLocaleString('en')).join('–');
  return `${range}${j.job_salary_period ? `/${j.job_salary_period.toLowerCase()}` : ''}`;
}

export function searchParams(s: Search, datePosted: 'week' | 'month'): URLSearchParams {
  // No `language`: it defaults to the country's language and still returns French/English postings; language=en
  // returned 1 job instead of 10 for Tunisia (2026-12-01 probe).
  const params = new URLSearchParams({ query: s.query, num_pages: '1', date_posted: datePosted, country: s.country });
  if (s.remote) params.set('work_from_home', 'true');
  if (s.country === 'tn') params.set('exclude_job_publishers', EXCLUDED_PUBLISHERS);
  return params;
}

interface SearchResult {
  jobs: JSearchJob[];
  remaining?: number;
}

async function search(s: Search, datePosted: 'week' | 'month', key: string): Promise<SearchResult> {
  const res = await fetch(`${ENDPOINT}?${searchParams(s, datePosted)}`, {
    headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': HOST },
    signal: AbortSignal.timeout(60_000),
  });
  const header = res.headers.get('x-ratelimit-requests-remaining');
  const remaining = header === null || header === '' ? undefined : Number(header);
  const body = (await res.json().catch(() => ({}))) as { data?: { jobs?: JSearchJob[] }; message?: string };
  if (!res.ok) throw new Error(`JSearch HTTP ${res.status}: ${body.message ?? 'no message'} (search "${s.query}" @ ${s.remote ? 'remote ' : ''}${s.country})`);
  return { jobs: body.data?.jobs ?? [], remaining: Number.isFinite(remaining) ? remaining : undefined };
}

export function toRawJob(j: JSearchJob, s: Search): RawJob | undefined {
  if (!j.job_id || !j.job_title || !j.employer_name) return undefined;
  const location =
    [latinPlace(j.job_city), latinPlace(j.job_state), countryName(j.job_country)]
      .flatMap((p) => p.split(', '))
      .filter((p, i, all) => p && all.indexOf(p) === i)
      .join(', ') || fallbackLocation(j);
  return {
    source: 'JSearch',
    sourceJobId: j.job_id,
    url: j.job_apply_link || j.job_google_link || '',
    title: j.job_title,
    company: j.employer_name,
    location,
    // work_from_home=true returns remote jobs only, even when job_is_remote says false (e.g. Jobgether postings)
    remote: j.job_is_remote === true || s.remote ? true : undefined,
    postedAt: parseDate(j.job_posted_at_datetime_utc) ?? parseDate(j.job_posted_at_timestamp),
    salary: salary(j),
    descriptionHtml: (j.job_description ?? '').replace(/\n/g, '<br>'),
    employmentType: j.job_employment_type ?? undefined, // null when Google Jobs has none
  };
}

export const jsearch: Collector = {
  source: 'JSearch',
  costly: true,
  enabled: () => Boolean(process.env.RAPIDAPI_KEY?.trim()),
  async collect(ctx: CollectContext) {
    const key = process.env.RAPIDAPI_KEY!.trim();
    const entries = ctx.cfg.list('jsearch_searches');
    const all: Search[] = [];
    for (const e of entries) {
      const s = parseSearch(e);
      if (s) all.push(s);
      else ctx.warn(`JSearch: search "${e}" ignored (format: "query @ country-code" or "query @ remote")`);
    }
    const out: RawJob[] = [];
    const picked = pickSearches(all, ctx.cfg.number('jsearch_requests_per_day'), ctx.now);
    let failed: unknown;
    for (const s of picked) {
      let result: SearchResult;
      try {
        result = await search(s, s.datePosted, key);
      } catch (err) {
        // keep the jobs of the searches that worked; fail the source only if every search failed
        failed ??= err;
        ctx.warn(err instanceof Error ? err.message : String(err));
        continue;
      }
      for (const j of result.jobs) {
        const raw = toRawJob(j, s);
        if (raw) out.push(raw);
      }
      const { remaining } = result;
      if (remaining !== undefined && remaining < LOW_QUOTA) ctx.warn(`JSearch quota low: ${remaining} searches left this month`);
      if (remaining === 0) break; // the next search would be refused
    }
    if (failed && out.length === 0) throw failed;
    return out;
  },
};
