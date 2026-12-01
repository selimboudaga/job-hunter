import { load } from 'cheerio';
import { fetchText } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import { politePause } from './detail.js';
import type { Collector, RawJob } from './types.js';

/**
 * Emploitic (Algeria). robots.txt allows the job pages. Each listing page embeds a schema.org SearchResultsPage whose
 * items are full JobPostings (title, description, date, company, place): no detail page needed.
 */
const PAGES = [1, 2, 3, 4, 5].map((p) => `https://emploitic.com/offres-d-emploi${p > 1 ? `?page=${p}` : ''}`);

interface LdItem {
  url?: string;
  item?: {
    '@type'?: string;
    title?: string;
    description?: string;
    datePosted?: string;
    employmentType?: string | string[];
    hiringOrganization?: { name?: string };
    jobLocation?: Array<{ address?: { addressLocality?: string; addressRegion?: string; addressCountry?: string } }>;
  };
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
function country(code?: string): string {
  if (!code) return '';
  try {
    return regionNames.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

export function parsePage(html: string): RawJob[] {
  const $ = load(html);
  const out: RawJob[] = [];
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    let data: { mainEntity?: { itemListElement?: LdItem[] } };
    try {
      data = JSON.parse($(el).text());
    } catch {
      continue;
    }
    for (const { url, item } of data.mainEntity?.itemListElement ?? []) {
      if (!url || !item?.title || item['@type'] !== 'JobPosting') continue;
      const a = item.jobLocation?.[0]?.address;
      out.push({
        source: 'Emploitic',
        sourceJobId: url.split('/').pop() ?? url, // e.g. "vertical-sales-engineer-r5hgw"
        url,
        title: item.title.trim(),
        company: item.hiringOrganization?.name?.trim() ?? '',
        location: [a?.addressLocality, a?.addressRegion, country(a?.addressCountry)].filter(Boolean).join(', '),
        postedAt: parseDate(item.datePosted),
        descriptionHtml: item.description ?? '',
        employmentType: Array.isArray(item.employmentType) ? item.employmentType.join(', ') : item.employmentType,
      });
    }
  }
  return out;
}

export const emploitic: Collector = {
  source: 'Emploitic',
  async collect() {
    const jobs = new Map<string, RawJob>();
    for (const [i, url] of PAGES.entries()) {
      if (i > 0) await politePause();
      for (const j of parsePage(await fetchText(url))) jobs.set(j.sourceJobId, j);
    }
    if (jobs.size === 0) throw new Error('no JobPosting data found: the page layout may have changed');
    return [...jobs.values()];
  },
};
