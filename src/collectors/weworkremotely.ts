import { load } from 'cheerio';
import { fetchText, sleep } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import type { Collector, RawJob } from './types.js';

// RSS feeds per category. Item title is "Company: Job title"; <region> says who can apply.
const FEEDS = [
  'https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss',
  'https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss',
  'https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss',
];

export const weworkremotely: Collector = {
  source: 'WeWorkRemotely',
  async collect() {
    const out: RawJob[] = [];
    for (const feed of FEEDS) {
      const $ = load(await fetchText(feed), { xml: true });
      $('item').each((_, el) => {
        const item = $(el);
        const fullTitle = item.children('title').text().trim();
        const sep = fullTitle.indexOf(': ');
        const link = item.children('link').text().trim();
        if (sep < 0 || !link) return;
        out.push({
          source: 'WeWorkRemotely',
          sourceJobId: item.children('guid').text().trim() || link,
          url: link,
          title: fullTitle.slice(sep + 2).trim(),
          company: fullTitle.slice(0, sep).trim(),
          location: [item.children('region').text(), item.children('country').text()].map((s) => s.trim()).filter(Boolean).join(', '),
          remote: true,
          postedAt: parseDate(item.children('pubDate').text().trim()),
          descriptionHtml: item.children('description').text(),
          employmentType: item.children('type').text().trim() || undefined,
        });
      });
      await sleep(500);
    }
    return out;
  },
};
