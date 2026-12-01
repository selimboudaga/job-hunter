import { fetchJson } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import type { Collector } from './types.js';

// 300 newest jobs per page, updated hourly; mostly Germany (often in German -> filtered by language).
interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description?: string;
  remote?: boolean;
  url: string;
  job_types?: string[];
  location?: string;
  created_at?: number;
}

export const arbeitnow: Collector = {
  source: 'Arbeitnow',
  async collect() {
    const data = await fetchJson<{ data?: ArbeitnowJob[] }>('https://www.arbeitnow.com/api/job-board-api');
    return (data.data ?? []).map((j) => ({
      source: 'Arbeitnow' as const,
      sourceJobId: j.slug,
      url: j.url,
      title: j.title.trim(),
      company: j.company_name.trim(),
      location: j.location?.trim() ?? '',
      remote: j.remote === true,
      postedAt: parseDate(j.created_at),
      descriptionHtml: j.description ?? '',
      employmentType: j.job_types?.join(', '),
    }));
  },
};
