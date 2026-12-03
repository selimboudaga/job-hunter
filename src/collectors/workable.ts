import { fetchJson, sleep } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import type { Collector, RawJob } from './types.js';

/**
 * Workable's public job search (jobs.workable.com, the site's own JSON API; robots.txt only disallows /search pages):
 * every job of every company hiring through Workable. We read all jobs located in Tunisia, which also covers remote
 * jobs open to Tunisia (Workable lists them with Tunisia among their locations). ~100 active jobs, all sectors (checked
 * 2026-12-03); the rule filter keeps the development ones. 20 per page, 1 request per second.
 */
const SEARCH = 'https://jobs.workable.com/api/v1/jobs';
const COUNTRY = 'Tunisia';
const MAX_PAGES = 10;

export interface WorkableJob {
  id: string;
  title: string;
  description?: string;
  requirementsSection?: string;
  benefitsSection?: string;
  url: string;
  employmentType?: string;
  locations?: string[];
  location?: { city?: string; subregion?: string | null; countryName?: string };
  created?: string;
  updated?: string;
  company?: { title?: string };
  workplace?: string; // remote | hybrid | on_site
}

interface Page {
  totalSize?: number;
  nextPageToken?: string;
  jobs?: WorkableJob[];
}

export function toRawJob(j: WorkableJob): RawJob | undefined {
  const company = j.company?.title?.trim();
  if (!j.id || !j.title?.trim() || !company || !j.url) return undefined;
  const place = [j.location?.city, j.location?.countryName].map((s) => s?.trim()).filter(Boolean).join(', ');
  const mode = (j.workplace ?? '').toLowerCase();
  return {
    source: 'Workable',
    sourceJobId: j.id,
    url: j.url,
    title: j.title.trim(),
    company,
    location: mode === 'hybrid' ? `${place} (Hybrid)` : place,
    remote: mode === 'remote' ? true : mode ? false : undefined,
    postedAt: parseDate(j.created) ?? parseDate(j.updated),
    descriptionHtml: [j.description, j.requirementsSection, j.benefitsSection].filter((s) => s?.trim()).join('\n'),
    employmentType: j.employmentType,
  };
}

export const workable: Collector = {
  source: 'Workable',
  async collect(ctx) {
    const out: RawJob[] = [];
    let token: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const params = new URLSearchParams({ location: COUNTRY });
      if (token) params.set('pageToken', token);
      let data: Page;
      try {
        data = await fetchJson<Page>(`${SEARCH}?${params}`);
      } catch (err) {
        if (page === 0) throw err; // nothing read: reported as the source's error
        ctx.warn(`Workable: page ${page + 1} failed (${err instanceof Error ? err.message : String(err)}), kept the first ${out.length} jobs`);
        break;
      }
      for (const j of data.jobs ?? []) {
        const raw = toRawJob(j);
        if (raw) out.push(raw);
      }
      token = data.nextPageToken;
      if (!token || !data.jobs?.length) break;
      await sleep(1000);
    }
    return out;
  },
};
