import { fetchJson, sleep } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import type { Collector, RawJob } from './types.js';

// Search API: 20 results per query. locationRestrictions lists the countries allowed to apply ([] = anywhere).
const QUERIES = [
  'full stack', 'backend', 'frontend', 'react', 'node.js', 'nestjs', 'typescript', 'javascript',
  'software engineer', 'web developer', 'junior', 'ai engineer', 'llm',
];

interface HimalayasJob {
  title: string;
  companyName: string;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string | null;
  salaryPeriod?: string | null;
  seniority?: string[];
  locationRestrictions?: string[];
  description?: string;
  pubDate?: number;
  applicationLink?: string;
  guid: string;
}

function salary(j: HimalayasJob): string | undefined {
  if (!j.minSalary && !j.maxSalary) return undefined;
  const range = [j.minSalary, j.maxSalary].filter(Boolean).map((n) => n!.toLocaleString('en')).join('–');
  return `${range} ${j.currency ?? ''}${j.salaryPeriod ? `/${j.salaryPeriod}` : ''}`.trim();
}

export const himalayas: Collector = {
  source: 'Himalayas',
  async collect() {
    const out: RawJob[] = [];
    for (const q of QUERIES) {
      const data = await fetchJson<{ jobs?: HimalayasJob[] }>(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}`);
      for (const j of data.jobs ?? []) {
        const countries = j.locationRestrictions ?? [];
        out.push({
          source: 'Himalayas',
          sourceJobId: j.guid,
          url: j.guid,
          title: j.title.trim(),
          company: j.companyName.trim(),
          location: countries.length ? countries.join(', ') : 'Worldwide',
          remote: true,
          allowedCountries: countries,
          postedAt: parseDate(j.pubDate),
          salary: salary(j),
          descriptionHtml: j.description ?? '',
          seniorityHint: j.seniority?.join(', '),
          employmentType: j.employmentType,
        });
      }
      await sleep(500); // polite pacing between queries
    }
    return out;
  },
};
