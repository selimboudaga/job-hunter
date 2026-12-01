import { fetchJson } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import type { Collector } from './types.js';

// Unified endpoint (the /api/v2 one is deprecated). Terms: credit Jobicy, link to the original job URL.
interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName: string;
  jobType?: string[];
  jobGeo?: string;
  jobLevel?: string;
  jobDescription?: string;
  pubDate?: string;
  annualSalaryMin?: number;
  annualSalaryMax?: number;
  salaryCurrency?: string;
}

export const jobicy: Collector = {
  source: 'Jobicy',
  async collect() {
    const data = await fetchJson<{ jobs?: JobicyJob[] }>('https://jobicy.com/api/jobs?count=100&industry=engineering');
    return (data.jobs ?? []).map((j) => ({
      source: 'Jobicy' as const,
      sourceJobId: String(j.id),
      url: j.url,
      title: j.jobTitle.trim(),
      company: j.companyName.trim(),
      location: j.jobGeo?.trim() ?? '',
      remote: true,
      postedAt: parseDate(j.pubDate),
      salary:
        j.annualSalaryMin && j.annualSalaryMax
          ? `${j.annualSalaryMin.toLocaleString('en')}–${j.annualSalaryMax.toLocaleString('en')} ${j.salaryCurrency ?? ''}/year`.trim()
          : undefined,
      descriptionHtml: j.jobDescription ?? '',
      seniorityHint: j.jobLevel,
      employmentType: j.jobType?.join(', '),
    }));
  },
};
