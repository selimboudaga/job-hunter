import { fetchText } from '../lib/http.js';
import { parseDate } from '../lib/time.js';
import { MAX_DETAILS_PER_RUN, politePause } from './detail.js';
import type { Collector, RawJob } from './types.js';

/**
 * Keejob publishes its active jobs for automated readers (https://www.keejob.com/llms.txt):
 * llms-full.txt = one line per job; each job also exists as Markdown (same URL, ".md").
 * Dev-looking new jobs get their Markdown page fetched for the description and required experience.
 */
const LIST_URL = 'https://www.keejob.com/llms-full.txt';
const LINE = /^- \[(.+?)\]\((https:\/\/www\.keejob\.com\/offres-emploi\/(\d+)\/[^)]+?)\.md\):\s*(.*)$/;

interface ListItem {
  id: string;
  title: string;
  url: string; // HTML page
  mdUrl: string;
  company: string;
  location: string;
  contract: string;
  mode: string; // "Sur site" | "Télétravail" | "Hybride" | ''
  postedAt?: Date;
}

export function parseList(text: string): ListItem[] {
  const out: ListItem[] = [];
  for (const line of text.split('\n')) {
    const m = LINE.exec(line.trim());
    if (!m) continue;
    const [, title, base, id, meta] = m as unknown as [string, string, string, string, string];
    const parts = meta.split(' · ').map((s) => s.trim());
    const dateIdx = parts.findIndex((p) => p.startsWith('publiée le'));
    const date = dateIdx >= 0 ? parts.splice(dateIdx, 1)[0]!.replace('publiée le', '').trim() : '';
    const modeIdx = parts.findIndex((p) => /^(sur site|télétravail|teletravail|hybride)$/i.test(p));
    const mode = modeIdx >= 0 ? parts.splice(modeIdx, 1)[0]! : '';
    out.push({
      id,
      title,
      url: `${base}/`,
      mdUrl: `${base}.md`,
      company: parts[0] ?? '',
      location: parts[1] ?? '',
      contract: parts[2] ?? '',
      mode,
      postedAt: parseDate(date),
    });
  }
  return out;
}

/** "Entre 2 et 5 ans" -> 2, "Plus de 5 ans" -> 5, "Moins d'un an" / "Débutant" -> 0. */
export function minYearsFromFrench(s: string): number | undefined {
  if (!s) return undefined;
  if (/moins|d[ée]butant|aucune|sans exp/i.test(s)) return 0;
  const n = /(\d+)/.exec(s);
  return n ? Number(n[1]) : undefined;
}

function field(md: string, name: string): string {
  return new RegExp(`^- \\*\\*${name}\\*\\*\\s*:\\s*(.+)$`, 'mi').exec(md)?.[1]?.trim() ?? '';
}

export const keejob: Collector = {
  source: 'Keejob',
  async collect(ctx) {
    const items = parseList(await fetchText(LIST_URL));
    const out: RawJob[] = [];
    let details = 0;
    for (const it of items) {
      const base: RawJob = {
        source: 'Keejob',
        sourceJobId: it.id,
        url: it.url,
        title: it.title,
        company: it.company,
        location: it.mode && /hybride/i.test(it.mode) ? `${it.location} (Hybride)` : it.location,
        remote: /t[ée]l[ée]travail/i.test(it.mode) ? true : it.mode ? false : undefined,
        postedAt: it.postedAt,
        descriptionHtml: '',
        employmentType: it.contract,
      };
      if (!ctx.looksRelevant(it.title) || ctx.isKnown('Keejob', it.id)) {
        out.push(base); // not a dev title (filtered on the title) or already stored
        continue;
      }
      if (details >= MAX_DETAILS_PER_RUN) continue; // left for the next run, not stored half-read
      try {
        if (details > 0) await politePause();
        details++;
        const md = await fetchText(it.mdUrl, { retries: 1 });
        const experience = field(md, 'Expérience');
        const description = md.split(/^## Description\s*$/m)[1]?.split(/^## Postuler\s*$/m)[0]?.trim() ?? '';
        out.push({
          ...base,
          descriptionHtml: [experience && `Expérience : ${experience}`, field(md, "Niveau d'études") && `Niveau d'études : ${field(md, "Niveau d'études")}`, description]
            .filter(Boolean)
            .join('\n\n')
            .replace(/\n/g, '<br>'),
          seniorityHint: experience,
          minYears: minYearsFromFrench(experience),
        });
      } catch (err) {
        ctx.warn(`Keejob: could not read job ${it.id} (${err instanceof Error ? err.message : String(err)}), retried next run`);
      }
    }
    return out;
  },
};
