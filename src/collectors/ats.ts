import { fetchJson, sleep } from '../lib/http.js';
import { decodeEntities } from '../lib/text.js';
import { parseDate } from '../lib/time.js';
import type { AppConfig } from '../sheet/config.js';
import type { CollectContext, Collector, RawJob } from './types.js';

/**
 * Public job-board APIs of companies on the config watchlists (no key, documented for job boards):
 *   Greenhouse  https://boards-api.greenhouse.io/v1/boards/<token>/jobs?content=true
 *   Lever       https://api.lever.co/v0/postings/<company>?mode=json
 *   Ashby       https://api.ashbyhq.com/posting-api/job-board/<board>
 * Watchlist entry: "token" or "token=Company name" (Lever and Ashby payloads carry no company name).
 * One company failing is a warning; the source fails only if every company failed. 1 request per second.
 */
type WatchKey = 'watchlist_greenhouse' | 'watchlist_lever' | 'watchlist_ashby';

export interface WatchEntry {
  token: string;
  name: string;
}

export function parseWatchlist(entries: string[]): WatchEntry[] {
  return entries
    .map((e) => {
      const [token = '', name = ''] = e.split('=').map((s) => s.trim());
      return { token, name: name || token.charAt(0).toUpperCase() + token.slice(1) };
    })
    .filter((e) => /^[A-Za-z0-9._-]+$/.test(e.token));
}

/** "Home based - EMEA", "Remote, Global", "Anywhere": the posting is remote. */
const REMOTE_WORDS = /\b(remote|home[ -]?based|anywhere|worldwide|distributed|t[ée]l[ée]travail)\b/i;

// ---------------------------------------------------------------- Greenhouse

export interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  company_name?: string;
  location?: { name?: string };
  first_published?: string;
  updated_at?: string;
  content?: string; // HTML, entity-escaped
}

export function greenhouseJob(j: GreenhouseJob, w: WatchEntry): RawJob | undefined {
  if (!j.id || !j.title?.trim() || !j.absolute_url) return undefined;
  const location = j.location?.name?.trim() ?? '';
  return {
    source: 'Greenhouse',
    sourceJobId: `${w.token}:${j.id}`,
    url: j.absolute_url,
    title: j.title.trim(),
    company: j.company_name?.trim() || w.name,
    location,
    remote: REMOTE_WORDS.test(location) ? true : undefined,
    postedAt: parseDate(j.first_published) ?? parseDate(j.updated_at),
    descriptionHtml: decodeEntities(j.content ?? ''),
  };
}

// ---------------------------------------------------------------- Lever

export interface LeverJob {
  id: string;
  text: string;
  hostedUrl: string;
  createdAt?: number;
  workplaceType?: string; // remote | hybrid | onsite | unspecified
  country?: string;
  categories?: { location?: string; allLocations?: string[]; commitment?: string };
  description?: string;
  lists?: Array<{ text?: string; content?: string }>;
  additional?: string;
}

export function leverJob(j: LeverJob, w: WatchEntry): RawJob | undefined {
  if (!j.id || !j.text?.trim() || !j.hostedUrl) return undefined;
  const places = j.categories?.allLocations?.length ? j.categories.allLocations.join('; ') : (j.categories?.location ?? '');
  const mode = (j.workplaceType ?? '').toLowerCase();
  const lists = (j.lists ?? []).map((l) => `<h3>${l.text ?? ''}</h3><ul>${l.content ?? ''}</ul>`).join('');
  return {
    source: 'Lever',
    sourceJobId: `${w.token}:${j.id}`,
    url: j.hostedUrl,
    title: j.text.trim(),
    company: w.name,
    location: mode === 'hybrid' ? `${places} (Hybrid)` : places,
    remote: mode === 'remote' || REMOTE_WORDS.test(places) ? true : mode === 'onsite' ? false : undefined,
    postedAt: parseDate(j.createdAt),
    descriptionHtml: [j.description, lists, j.additional].filter(Boolean).join('\n'),
    employmentType: j.categories?.commitment,
  };
}

// ---------------------------------------------------------------- Ashby

export interface AshbyJob {
  id: string;
  title: string;
  jobUrl: string;
  location?: string;
  secondaryLocations?: Array<{ location?: string }>;
  isRemote?: boolean;
  workplaceType?: string; // Remote | Hybrid | OnSite
  isListed?: boolean;
  publishedAt?: string;
  employmentType?: string;
  descriptionHtml?: string;
}

export function ashbyJob(j: AshbyJob, w: WatchEntry): RawJob | undefined {
  if (!j.id || !j.title?.trim() || !j.jobUrl || j.isListed === false) return undefined;
  const places = [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].filter(Boolean).join('; ');
  const mode = (j.workplaceType ?? '').toLowerCase();
  return {
    source: 'Ashby',
    sourceJobId: `${w.token}:${j.id}`,
    url: j.jobUrl,
    title: j.title.trim(),
    company: w.name,
    location: mode === 'hybrid' ? `${places} (Hybrid)` : places,
    remote: j.isRemote === true || mode === 'remote' ? true : mode === 'onsite' ? false : undefined,
    postedAt: parseDate(j.publishedAt),
    descriptionHtml: j.descriptionHtml ?? '',
    employmentType: j.employmentType,
  };
}

// ---------------------------------------------------------------- collectors

function watchCollector<T>(
  source: 'Greenhouse' | 'Lever' | 'Ashby',
  key: WatchKey,
  url: (token: string) => string,
  jobs: (data: unknown) => T[],
  map: (job: T, w: WatchEntry) => RawJob | undefined,
): Collector {
  return {
    source,
    configured: (cfg: AppConfig) => parseWatchlist(cfg.list(key)).length > 0,
    async collect(ctx: CollectContext) {
      const list = parseWatchlist(ctx.cfg.list(key));
      const out: RawJob[] = [];
      const failed: string[] = [];
      for (const [i, w] of list.entries()) {
        if (i > 0) await sleep(1000);
        try {
          for (const j of jobs(await fetchJson<unknown>(url(w.token), { timeoutMs: 60_000 }))) {
            const raw = map(j, w);
            if (raw) out.push(raw);
          }
        } catch (err) {
          failed.push(`${w.token} (${err instanceof Error ? err.message : String(err)})`);
        }
      }
      if (failed.length && failed.length === list.length) throw new Error(`every ${source} board failed: ${failed.join('; ')}`);
      if (failed.length) ctx.warn(`${source}: board(s) failed, check ${key}: ${failed.join('; ')}`);
      return out;
    },
  };
}

export const greenhouse = watchCollector<GreenhouseJob>(
  'Greenhouse',
  'watchlist_greenhouse',
  (t) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t)}/jobs?content=true`,
  (d) => (d as { jobs?: GreenhouseJob[] }).jobs ?? [],
  greenhouseJob,
);

export const lever = watchCollector<LeverJob>(
  'Lever',
  'watchlist_lever',
  (t) => `https://api.lever.co/v0/postings/${encodeURIComponent(t)}?mode=json`,
  (d) => (Array.isArray(d) ? (d as LeverJob[]) : []),
  leverJob,
);

export const ashby = watchCollector<AshbyJob>(
  'Ashby',
  'watchlist_ashby',
  (t) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t)}`,
  (d) => (d as { jobs?: AshbyJob[] }).jobs ?? [],
  ashbyJob,
);
