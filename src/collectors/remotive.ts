import { fetchJson } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import type { Collector } from './types.js';

// Free API: latest jobs only (no filters), delayed 24 h. Terms: max ~4 calls/day, link back to Remotive.
interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  candidate_required_location?: string;
  publication_date?: string;
  salary?: string;
  description?: string;
  job_type?: string;
}

export const remotive: Collector = {
  source: 'Remotive',
  async collect() {
    const data = await fetchJson<{ jobs?: RemotiveJob[] }>('https://remotive.com/api/remote-jobs');
    return (data.jobs ?? []).map((j) => ({
      source: 'Remotive' as const,
      sourceJobId: String(j.id),
      url: j.url,
      title: j.title.trim(),
      company: j.company_name.trim(),
      location: j.candidate_required_location?.trim() ?? '',
      remote: true,
      postedAt: parseDate(j.publication_date),
      salary: j.salary?.trim() || undefined,
      descriptionHtml: j.description ?? '',
      employmentType: j.job_type,
    }));
  },
};
