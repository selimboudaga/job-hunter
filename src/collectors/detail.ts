import type { CheerioAPI } from 'cheerio';
import { sleep } from '../lib/http.js';

/** Max detail pages fetched per source per run (politeness). Jobs left over are retried on the next run. */
export const MAX_DETAILS_PER_RUN = 40;

/** ~1–1.5 s between requests to the same site. */
export const politePause = () => sleep(1000 + Math.random() * 500);

export interface JobPostingLd {
  title?: string;
  description?: string;
  datePosted?: string;
  employmentType?: string | string[];
  hiringOrganization?: { name?: string };
  jobLocation?: { address?: { addressLocality?: string; addressRegion?: string; addressCountry?: string | { name?: string } } } | Array<unknown>;
  experienceRequirements?: unknown;
}

/** The schema.org JobPosting embedded in a job page (the data Google Jobs reads), if any. */
export function jobPostingFromHtml($: CheerioAPI): JobPostingLd | undefined {
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    let data: unknown;
    try {
      data = JSON.parse($(el).text());
    } catch {
      continue;
    }
    const nodes = (Array.isArray(data) ? data : [data]).flatMap((n) =>
      n && typeof n === 'object' && '@graph' in n ? ((n as { '@graph': unknown[] })['@graph'] ?? []) : [n],
    );
    const job = nodes.find((n) => n && typeof n === 'object' && (n as { '@type'?: unknown })['@type'] === 'JobPosting');
    if (job) return job as JobPostingLd;
  }
  return undefined;
}

export function ldLocation(ld: JobPostingLd): string {
  const loc = Array.isArray(ld.jobLocation) ? (ld.jobLocation[0] as JobPostingLd['jobLocation']) : ld.jobLocation;
  const a = loc && !Array.isArray(loc) ? loc.address : undefined;
  if (!a) return '';
  const country = typeof a.addressCountry === 'object' ? a.addressCountry?.name : a.addressCountry;
  return [a.addressLocality, a.addressRegion, country].filter(Boolean).join(', ');
}
