import { fetchJson } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import type { Collector } from './types.js';

// Returns ~100 latest jobs; element 0 is a legal notice. Terms: link back and mention Remote OK.
interface RemoteOkJob {
  id?: string;
  slug?: string;
  date?: string;
  company?: string;
  position?: string;
  location?: string;
  description?: string;
  url?: string;
  salary_min?: number;
  salary_max?: number;
}

export const remoteok: Collector = {
  source: 'RemoteOK',
  async collect() {
    const data = await fetchJson<RemoteOkJob[]>('https://remoteok.com/api');
    return data
      .filter((j) => j.id && j.position && j.company && j.url)
      .map((j) => ({
        source: 'RemoteOK' as const,
        sourceJobId: String(j.id),
        url: j.url!,
        title: j.position!.trim(),
        company: j.company!.trim(),
        location: j.location?.trim() ?? '',
        remote: true,
        postedAt: parseDate(j.date),
        salary: j.salary_min && j.salary_max ? `$${j.salary_min.toLocaleString('en')}–$${j.salary_max.toLocaleString('en')}/year` : undefined,
        descriptionHtml: j.description ?? '',
      }));
  },
};
