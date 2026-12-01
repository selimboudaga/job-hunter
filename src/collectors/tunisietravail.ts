import { load } from 'cheerio';
import { fetchText } from '../lib/http.js';
import { termMatcher } from '../lib/text.js';
import { parseDate } from '../lib/time.js';
import { jobPostingFromHtml, ldLocation, MAX_DETAILS_PER_RUN, politePause } from './detail.js';
import type { Collector, RawJob } from './types.js';

/**
 * TunisieTravail (WordPress, robots.txt allows all): RSS feed of the latest posts, titled "Company recrute Job".
 * The feed text is cut short, so dev-looking new posts get their page fetched (post body + schema.org JobPosting).
 */
const FEED = 'https://www.tunisietravail.net/feed/';
const PLACES = termMatcher([
  'tunis', 'ariana', 'ben arous', 'manouba', 'sousse', 'monastir', 'mahdia', 'sfax', 'nabeul', 'bizerte', 'kairouan',
  'gabes', 'gafsa', 'medenine', 'beja', 'jendouba', 'zaghouan', 'kasserine', 'tozeur', 'kebili', 'siliana', 'sidi bouzid', 'le kef', 'tataouine',
]);

interface FeedItem {
  id: string;
  url: string;
  title: string;
  company: string;
  categories: string[];
  postedAt?: Date;
  summary: string;
}

export function parseFeed(xml: string): FeedItem[] {
  const $ = load(xml, { xml: true });
  return $('item')
    .toArray()
    .map((el) => {
      const item = $(el);
      const full = item.children('title').text().trim();
      const m = /^(.+?)\s+recrute(?:nt)?\s+(.+)$/i.exec(full);
      const url = item.children('link').text().trim();
      const id = /[?&]p=(\d+)/.exec(item.children('guid').text())?.[1] ?? /-(\d+)\/?$/.exec(url)?.[1] ?? url;
      return {
        id,
        url,
        title: (m ? m[2]! : full).trim(),
        company: (m ? m[1]! : '').trim(),
        categories: item.children('category').map((_, c) => $(c).text().trim()).get(),
        postedAt: parseDate(item.children('pubDate').text().trim()),
        summary: item.children('description').text().trim(),
      };
    })
    .filter((i) => i.url && i.title);
}

function cityFrom(categories: string[]): string {
  for (const c of categories) {
    const place = PLACES(c);
    if (place) return `${c}, Tunisie`;
  }
  return categories.includes('Tunisie') ? 'Tunisie' : '';
}

export const tunisietravail: Collector = {
  source: 'TunisieTravail',
  async collect(ctx) {
    const items = parseFeed(await fetchText(FEED));
    if (items.length === 0) throw new Error('feed has no items: the feed may have changed');
    const out: RawJob[] = [];
    let details = 0;
    for (const it of items) {
      const base: RawJob = {
        source: 'TunisieTravail',
        sourceJobId: it.id,
        url: it.url,
        title: it.title,
        company: it.company,
        location: cityFrom(it.categories),
        postedAt: it.postedAt,
        descriptionHtml: it.summary,
      };
      if (!ctx.looksRelevant(it.title) || ctx.isKnown('TunisieTravail', it.id)) {
        out.push(base);
        continue;
      }
      if (details >= MAX_DETAILS_PER_RUN) continue; // retried next run
      try {
        await politePause();
        details++;
        const $ = load(await fetchText(it.url, { retries: 1 }));
        const ld = jobPostingFromHtml($);
        const body = $('.PostContent').first().html() ?? '';
        out.push({
          ...base,
          location: (ld && ldLocation(ld)) || base.location,
          descriptionHtml: body || ld?.description || it.summary,
          employmentType: Array.isArray(ld?.employmentType) ? ld.employmentType.join(', ') : ld?.employmentType,
        });
      } catch (err) {
        ctx.warn(`TunisieTravail: could not read post ${it.id} (${err instanceof Error ? err.message : String(err)}), retried next run`);
      }
    }
    return out;
  },
};
