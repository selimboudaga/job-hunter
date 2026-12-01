import { load } from 'cheerio';
import { fetchText } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import { jobPostingFromHtml, ldLocation, MAX_DETAILS_PER_RUN, politePause } from './detail.js';
import type { Collector, RawJob } from './types.js';

/**
 * Tanitjobs: server-rendered listing pages (robots.txt allows them; keyword-search URLs are disallowed, so we
 * use category pages and the all-jobs list instead). Detail pages carry a schema.org JobPosting.
 */
const LISTINGS = [
  'https://www.tanitjobs.com/categories/705/informatique-jobs/',
  'https://www.tanitjobs.com/categories/705/informatique-jobs/?page=2',
  'https://www.tanitjobs.com/categories/381/technologie-de-l-information-jobs/',
  'https://www.tanitjobs.com/categories/381/technologie-de-l-information-jobs/?page=2',
  // newest jobs in every category: dev jobs filed under another category are not missed
  'https://www.tanitjobs.com/jobs/',
  'https://www.tanitjobs.com/jobs/?page=2',
  'https://www.tanitjobs.com/jobs/?page=3',
];

interface Card {
  id: string;
  url: string;
  title: string;
  company: string;
  location: string;
  type: string;
  snippet: string;
}

export function parseCards(html: string): Card[] {
  const $ = load(html);
  const out: Card[] = [];
  $('.sj-card-content').each((_, el) => {
    const card = $(el);
    const link = card.find('.sj-card-title a').first();
    const url = link.attr('href') ?? '';
    const id = /\/job\/(\d+)\//.exec(url)?.[1];
    if (!id) return;
    out.push({
      id,
      url,
      title: link.text().trim(),
      company: card.find('.sj-card-company a').first().text().trim(),
      location: card.find('.sj-loc').first().text().trim(),
      type: card.find('.sj-type').first().text().trim(),
      snippet: card.find('.sj-card-desc').first().text().trim(),
    });
  });
  return out;
}

export const tanitjobs: Collector = {
  source: 'Tanitjobs',
  // Tanitjobs answers 403 to GitHub Actions IPs (bot protection, never bypassed): in CI its jobs come from the
  // Tanitjobs alert emails (GmailAlert source) instead. Still runs from a normal machine.
  enabled: () => !process.env.GITHUB_ACTIONS,
  async collect(ctx) {
    const cards = new Map<string, Card>();
    for (const [i, url] of LISTINGS.entries()) {
      if (i > 0) await politePause();
      for (const c of parseCards(await fetchText(url))) if (!cards.has(c.id)) cards.set(c.id, c);
    }
    if (cards.size === 0) throw new Error('no job cards found: the page layout may have changed');

    const out: RawJob[] = [];
    let details = 0;
    for (const c of cards.values()) {
      const base: RawJob = {
        source: 'Tanitjobs',
        sourceJobId: c.id,
        url: c.url,
        title: c.title,
        company: c.company,
        location: c.location,
        descriptionHtml: c.snippet,
        employmentType: c.type,
      };
      if (!ctx.looksRelevant(c.title) || ctx.isKnown('Tanitjobs', c.id)) {
        out.push(base);
        continue;
      }
      if (details >= MAX_DETAILS_PER_RUN) continue; // retried next run
      try {
        await politePause();
        details++;
        const ld = jobPostingFromHtml(load(await fetchText(c.url, { retries: 1 })));
        out.push({
          ...base,
          location: c.location || (ld ? ldLocation(ld) : ''),
          postedAt: parseDate(ld?.datePosted),
          descriptionHtml: ld?.description || c.snippet,
        });
      } catch (err) {
        ctx.warn(`Tanitjobs: could not read job ${c.id} (${err instanceof Error ? err.message : String(err)}), retried next run`);
      }
    }
    return out;
  },
};
