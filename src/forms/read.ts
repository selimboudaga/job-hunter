/**
 * readForm: where the questions of a job's application form come from, in this order:
 *   1. the apply / posting link is an ATS we can read (Greenhouse API, Workable API, Lever apply page);
 *   2. the posting text names the employer's apply link (e.g. "Apply at careers.example.com/…");
 *   3. the apply link is an unknown site (company careers page): its HTML <form>;
 *   4. the posting comes from a job board that hides the employer link: the same posting on the company's public ATS
 *      board (src/forms/discover.ts), trusted only when its text matches the kit;
 *   5. otherwise the standard questions for that site (src/forms/standard.ts).
 * Login pages, JavaScript-only pages and bot checks are never worked around: they lead to 5.
 */
import { htmlToText } from '../lib/text.js';
import { MIN_OVERLAP, discoverPosting, textOverlap } from './discover.js';
import { detectAts, loginSite, parseUrl, type AtsRef } from './detect.js';
import type { FormFetcher } from './fetch.js';
import { parseGreenhouse, parseHtmlForm, parseLever, parseWorkable, type GhJob, type WkForm } from './parsers.js';
import { standardFields } from './standard.js';
import type { FormField, FormJob, FormSpec } from './types.js';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface AtsForm {
  fields: FormField[];
  /** Posting text on the ATS (to check a discovered posting is the same job). */
  text?: string;
  url: string;
}

/** Reads the form of an ATS posting. undefined = this ATS has no readable public form (Ashby, SmartRecruiters) or the job is gone. */
export async function readAtsForm(ref: AtsRef, f: FormFetcher): Promise<AtsForm | undefined> {
  switch (ref.ats) {
    case 'greenhouse': {
      const job = await f.json<GhJob>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(ref.board)}/jobs/${ref.id}?questions=true`);
      if (!job?.questions?.length) return undefined;
      return { fields: parseGreenhouse(job), text: htmlToText(job.content ?? ''), url: job.absolute_url ?? `https://job-boards.greenhouse.io/${ref.board}/jobs/${ref.id}` };
    }
    case 'workable': {
      const form = await f.json<WkForm>(`https://apply.workable.com/api/v1/jobs/${encodeURIComponent(ref.shortcode)}/form`);
      if (!Array.isArray(form) || !form.length) return undefined;
      let text: string | undefined;
      if (ref.account) {
        const d = await f.json<{ description?: string; requirements?: string; benefits?: string }>(
          `https://apply.workable.com/api/v1/accounts/${encodeURIComponent(ref.account)}/jobs/${encodeURIComponent(ref.shortcode)}`,
        ).catch(() => undefined);
        if (d) text = htmlToText(`${d.description ?? ''}\n${d.requirements ?? ''}\n${d.benefits ?? ''}`);
      }
      const url = ref.account ? `https://apply.workable.com/${ref.account}/j/${ref.shortcode}/apply/` : `https://apply.workable.com/j/${ref.shortcode}/apply/`;
      return { fields: parseWorkable(form), ...(text ? { text } : {}), url };
    }
    case 'lever': {
      const url = `https://jobs.lever.co/${ref.company}/${ref.id}/apply`;
      const html = await f.text(url, { robots: true });
      if (!html) return undefined;
      const fields = parseLever(html);
      return fields.length ? { fields, text: htmlToText(html.slice(0, 200_000)), url } : undefined;
    }
    default:
      return undefined;
  }
}

/** Links written in the posting text that point to an application page (not to the job board itself). */
export function applyLinksInText(description: string, boardHost: string): string[] {
  const out: string[] = [];
  // "Apply at careers.example.com/x" (no scheme) and plain https links
  const re = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s)\]>"',;]*)?/gi;
  for (const m of description.matchAll(re)) {
    const raw = m[0].replace(/[.]+$/, '');
    if (/@/.test(description.slice(Math.max(0, m.index - 1), m.index))) continue; // e-mail domain
    const url = parseUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!url || url.pathname === '/' || url.hostname === boardHost || url.hostname.endsWith(`.${boardHost}`)) continue;
    const near = description.slice(Math.max(0, m.index - 80), m.index).toLowerCase();
    if (detectAts(url.href) || /apply|postul|candidat|application/.test(near)) out.push(url.href);
  }
  return [...new Set(out)].slice(0, 3);
}

function atsName(ref: AtsRef | undefined, site: string): string {
  return ref?.ats ?? site;
}

export async function readForm(job: FormJob, f: FormFetcher): Promise<FormSpec & { warnings: string[] }> {
  const warnings: string[] = [];
  const postingUrls = [...new Set([job.applyUrl, job.url].map((u) => u.trim()).filter(Boolean))];
  const board = postingUrls.map(loginSite).find(Boolean) ?? '';
  const boardHost = parseUrl(postingUrls[0] ?? '')?.hostname ?? '';
  let site = board;

  const fromRef = async (ref: AtsRef, check?: { kitText: string }): Promise<FormSpec | undefined> => {
    site = ref.ats;
    let form: AtsForm | undefined;
    try {
      form = await readAtsForm(ref, f);
    } catch (e) {
      warnings.push(`${ref.ats} form not read: ${errMsg(e)}`);
      return undefined;
    }
    if (!form || !form.fields.length) return undefined;
    if (check && form.text) {
      const overlap = textOverlap(check.kitText, form.text);
      if (overlap !== undefined && overlap < MIN_OVERLAP) {
        warnings.push(`${ref.ats} posting found by company name does not match the kit text (overlap ${overlap.toFixed(2)}): not used`);
        return undefined;
      }
    }
    return { source: ref.ats as FormSpec['source'], fields: form.fields, formUrl: form.url, site: ref.ats };
  };

  // 1. the links themselves
  for (const url of postingUrls) {
    const ref = detectAts(url);
    if (!ref) continue;
    const spec = await fromRef(ref);
    if (spec) return { ...spec, warnings };
    return { source: 'standard', fields: standardFields(job, ref.ats), formUrl: url, site: ref.ats, warnings };
  }

  // 2. + 3. apply links in the posting text, and unknown sites (company careers pages)
  const candidates = [...applyLinksInText(job.description, boardHost), ...postingUrls.filter((u) => !loginSite(u))];
  for (const url of [...new Set(candidates)]) {
    if (loginSite(url)) continue;
    const ref = detectAts(url);
    if (ref) {
      const spec = await fromRef(ref);
      if (spec) return { ...spec, warnings };
      continue;
    }
    try {
      const html = await f.text(url, { robots: true });
      if (!html) continue;
      const parsed = parseHtmlForm(html);
      if (Array.isArray(parsed) && parsed.length) return { source: 'html', fields: parsed, formUrl: url, site: 'html', warnings };
      // an "Apply" button to an ATS on the careers page
      const linked = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!).find((h) => detectAts(h));
      if (linked) {
        const spec = await fromRef(detectAts(linked)!);
        if (spec) return { ...spec, warnings };
      }
    } catch (e) {
      warnings.push(`apply page ${url} not read: ${errMsg(e)}`);
    }
  }

  // 4. the company's public ATS board (job boards hide the employer link)
  if (job.company.trim()) {
    try {
      const found = await discoverPosting(job.company, job.title, f);
      if (found) {
        const kitText = job.description;
        if (found.text) {
          const overlap = textOverlap(kitText, found.text);
          if (overlap !== undefined && overlap < MIN_OVERLAP) {
            warnings.push(`${found.ref.ats} posting "${found.title}" does not match the kit text (overlap ${overlap.toFixed(2)}): not used`);
          } else {
            const spec = await fromRef(found.ref, { kitText });
            if (spec) return { ...spec, formUrl: spec.formUrl ?? found.url, warnings };
            return { source: 'standard', fields: standardFields(job, found.ref.ats), formUrl: found.url, site: found.ref.ats, warnings };
          }
        } else {
          const spec = await fromRef(found.ref, { kitText });
          if (spec) return { ...spec, warnings };
          if ((found.ref.ats === 'ashby' || found.ref.ats === 'smartrecruiters') && found.score >= 2) {
            // no text to compare: only an exact title match is trusted for the link
            return { source: 'standard', fields: standardFields(job, found.ref.ats), formUrl: found.url, site: found.ref.ats, warnings };
          }
        }
      }
    } catch (e) {
      warnings.push(`company job board lookup failed: ${errMsg(e)}`);
    }
  }

  // 5. the usual questions
  return { source: 'standard', fields: standardFields(job, atsName(undefined, site)), site, warnings };
}
