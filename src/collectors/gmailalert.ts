import { createHash } from 'node:crypto';
import { load, type CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { appsScriptConfigured, callAppsScript } from '../lib/appsScript.js';
import { decodeEntities, truncate } from '../lib/text.js';
import { parseDate } from '../lib/time.js';
import type { Collector, RawJob } from './types.js';

/**
 * Job-alert emails (LinkedIn, Indeed, Tanitjobs, Keejob, Glassdoor, others) that a Gmail filter puts under the label
 * "jobs/raw". Read through the Apps Script web app (apps-script/Alerts.gs, action listAlerts). Only what the email
 * says is used (title, company, location, link): job pages are never fetched (no LinkedIn/Indeed scraping).
 *
 * Messages older than ACK_AFTER_DAYS are then acknowledged (moved to "jobs/processed"): newer ones are read again by
 * the next runs (deduped by source|sourceJobId), so a later failing stage never loses a job.
 *
 * Parsers are heuristic: each job link (provider-specific id in the href) defines a card = the largest block around
 * it that holds no other job link; the title is the link text, company/location are the next short lines of the card.
 */
const LIST_DAYS = 7;
const LIST_MAX_MESSAGES = 50;
const ACK_AFTER_DAYS = 3;
const DAY_MS = 24 * 3600 * 1000;
const CARD_MAX_TEXT = 1500;

export interface AlertMessage {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  date: string; // ISO, Tunis time
  html: string;
}

export type AlertProvider = 'LinkedIn' | 'Indeed' | 'Tanitjobs' | 'Keejob' | 'Glassdoor' | 'generic';

export interface JobLink {
  provider: AlertProvider;
  id: string; // sourceJobId, e.g. "linkedin:3912345678"
  url: string; // canonical, no tracking
}

// ---------------------------------------------------------------- links

function decodeLayers(href: string): string[] {
  const out = [href];
  let cur = href;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(cur);
      if (next === cur) break;
      out.push(next);
      cur = next;
    } catch {
      break;
    }
  }
  return out;
}

const INDEED_KEEP_HOST = /^(?:(?:www|[a-z]{2})\.indeed\.com|(?:www\.)?indeed\.[a-z]{2,3}(?:\.[a-z]{2})?)$/;

/** Provider-specific job link -> id + canonical URL (tracking stripped). Also finds links wrapped in a redirect. */
export function matchJobLink(href: string): JobLink | undefined {
  for (const s of decodeLayers(href.trim())) {
    let m = /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?#\s]*?-)?(\d{6,})/i.exec(s) ?? /linkedin\.com\/[^\s]*?[?&]currentJobId=(\d{6,})/i.exec(s);
    if (m) return { provider: 'LinkedIn', id: `linkedin:${m[1]}`, url: `https://www.linkedin.com/jobs/view/${m[1]}/` };

    m = /\b((?:[a-z0-9-]+\.)*indeed\.[a-z.]{2,8})\/[^\s]*?[?&](?:jk|vjk)=([0-9a-f]{16})\b/i.exec(s);
    if (m) {
      const host = m[1]!.toLowerCase();
      const keep = INDEED_KEEP_HOST.test(host) ? host : 'www.indeed.com';
      const jk = m[2]!.toLowerCase();
      return { provider: 'Indeed', id: `indeed:${jk}`, url: `https://${keep}/viewjob?jk=${jk}` };
    }

    m = /tanitjobs\.com\/job\/(\d+)(?:\/([^/?#&\s"']+))?/i.exec(s);
    if (m) return { provider: 'Tanitjobs', id: `tanitjobs:${m[1]}`, url: `https://www.tanitjobs.com/job/${m[1]}/${m[2] ? `${m[2]}/` : ''}` };

    m = /keejob\.com\/offres-emploi\/(\d+)(?:\/([^/?#&\s"']+?))?(?:\.md)?(?:[/?#]|$)/i.exec(s);
    if (m) return { provider: 'Keejob', id: `keejob:${m[1]}`, url: `https://www.keejob.com/offres-emploi/${m[1]}/${m[2] ? `${m[2]}/` : ''}` };

    m = /glassdoor\.[a-z.]{2,8}\/[^\s]*?[?&](?:jobListingId|jl)=(\d{5,})/i.exec(s);
    if (m) return { provider: 'Glassdoor', id: `glassdoor:${m[1]}`, url: `https://www.glassdoor.com/job-listing/j?jl=${m[1]}` };
  }
  return undefined;
}

const NOT_A_JOB_LINK = /unsubscribe|d[ée]sinscri|d[ée]sabonn|\/(?:preferences|settings|privacy|help|legal|terms|feedback|account)\b|manage[-_]?alerts?|(?:email|notification)s?[-_]?settings/i;

/** Generic link id: sha1 of the URL without query/hash (or of the full URL when the path is shared by other links). */
function genericId(href: string, useFull: boolean): string {
  return `alert:${createHash('sha1').update(useFull ? href : stripQuery(href)).digest('hex')}`;
}

function stripQuery(href: string): string {
  try {
    const u = new URL(href);
    return `${u.origin}${u.pathname}`;
  } catch {
    return href.split(/[?#]/)[0]!;
  }
}

// ---------------------------------------------------------------- text

const INVISIBLE = /[​-‍⁠﻿͏­᠎]/g;

export function cleanText(s: string): string {
  return decodeEntities(s)
    .replace(INVISIBLE, '')
    .replace(/[   ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lines that are UI badges / metadata, never a title, company or location. */
const BADGE = new RegExp(
  '^(?:' +
    [
      'easy apply', 'candidature simplifi[ée]e', 'easily apply', 'candidature facile', 'apply with your indeed resume',
      'actively recruiting', 'recrutement actif', 'actively hiring', 'promoted', 'promu(?:e)?', 'sponsored', 'sponsoris[ée]e?',
      'new', 'nouveau', 'nouvelle', 'just posted', 'today', "aujourd['’]hui", 'urgently hiring', 'recrutement urgent',
      'hiring multiple candidates', 'responsive employer', 'employeur r[ée]actif', 'be an early applicant',
      'soyez parmi les premiers candidats', 'top applicant', 'fast growing', 'in your network', 'dans votre r[ée]seau',
      'your profile matches.*', 'votre profil correspond.*', 'typically responds.*', 'responds within.*', 'r[ée]pond (?:g[ée]n[ée]ralement|sous).*',
      'view job', 'view jobs?', 'voir l[\'’]offre', 'voir les offres', 'see (?:all|more) jobs?.*', 'apply(?: now)?', 'postuler(?: maintenant)?',
      'more details', 'plus de d[ée]tails', 'details', 'd[ée]tails', 'learn more', 'en savoir plus',
      '(?:posted |publi[ée]e? )?\\d+\\+? ?(?:minutes?|min|hours?|h|days?|d|weeks?|w|months?|jours?|heures?|semaines?|mois) ago',
      '(?:posted |publi[ée]e? )?il y a .*', '(?:posted |publi[ée]e? )?(?:yesterday|hier)', 'active \\d+ .*ago',
      '\\d+\\+? (?:applicants?|candidats?|candidatures?|connections?|relations?|alumni|anciens?(?: [ée]l[èe]ves)?|school alumni|company alumni).*',
      '\\d+ (?:company )?alumni.*', '.*\\balumni work(?:s)? here', '\\d+(?:[.,]\\d)?\\s*★?', '★+',
    ].join('|') +
    ')$',
  'i',
);
const CTA = /^(?:view|see|apply|voir|postuler|consulter|candidater)\b|^(?:more|plus de) d[ée]tails|^learn more|^en savoir plus/i;
const SALARY = /(?:[$€£]|\b(?:TND|DT|USD|EUR|GBP|dinars?)\b)\s*\d|\d[\d\s.,]*\s*(?:k|K)?\s*(?:[$€£]|\b(?:TND|DT|USD|EUR|GBP|dinars?)\b)/;
const REMOTE = /(?<![\p{L}\p{N}])(?:remote|[àa] distance|t[ée]l[ée]travail|work from home|full[- ]remote)(?![\p{L}\p{N}])/iu;
const HYBRID = /(?<![\p{L}\p{N}])(?:hybrid|hybride)(?![\p{L}\p{N}])/iu;

/** "Junior Dev · Easy Apply" -> "Junior Dev"; "new Junior Dev" (Indeed badge) -> "Junior Dev". */
export function cleanTitle(s: string): string {
  let t = cleanText(s);
  for (let i = 0; i < 3; i++) {
    const before = t;
    t = t.replace(/\s*[·•|–-]\s*(?:easy apply|candidature simplifi[ée]e|actively recruiting|recrutement actif|promoted|promu|new|nouveau|easily apply)\s*$/i, '');
    t = t.replace(/^new\s+(?=\S)/, '').replace(/\s*\((?:new|nouveau)\)\s*$/i, '');
    if (t === before) break;
  }
  return t.trim();
}

function isBadge(line: string): boolean {
  return BADGE.test(line);
}

/** "Acme Corp 4.2" / "Acme Corp 3,9 ★" (Indeed rating) -> "Acme Corp" */
function cleanCompany(s: string): string {
  return cleanText(s).replace(/\s+\d[.,]\d\s*★?$/, '').replace(/\s*★+$/, '').trim();
}

function looksLikeLocation(line: string): boolean {
  if (!line || line.length > 70 || isBadge(line) || SALARY.test(line)) return false;
  if (/[.…!?:]$/.test(line) || line.endsWith('...')) return false;
  return line.split(/\s+/).length <= 8;
}

const BLOCK_TAG = /<\/?(?:p|div|tr|td|th|li|ul|ol|h[1-6]|table|tbody|thead|tfoot|section|article|center|header|footer|blockquote|dl|dt|dd)\b[^>]*>|<br\s*\/?>/gi;

/** Visible text of an element, one line per block (paragraph, cell, row, line break). */
function blockLines($: CheerioAPI, el: Element): string[] {
  const html = $.html(el).replace(BLOCK_TAG, '\n');
  return load(`<body>${html}</body>`)('body')
    .text()
    .split('\n')
    .map(cleanText)
    .filter(Boolean);
}

// ---------------------------------------------------------------- cards

interface Group {
  link: JobLink;
  anchors: Element[];
}

/** Largest ancestor of `start` (up to body) that contains no anchor of another job and stays card-sized. */
function cardOf($: CheerioAPI, start: Element, id: string, idOf: Map<Element, string>): Element {
  let card = start;
  let cur = start.parent;
  while (cur && cur.type === 'tag' && cur.name !== 'html') {
    const el = cur as Element;
    if (cleanText($(el).text()).length > CARD_MAX_TEXT) break;
    let foreign = false;
    $(el)
      .find('a[href]')
      .each((_, a) => {
        const other = idOf.get(a);
        if (other && other !== id) {
          foreign = true;
          return false;
        }
        return undefined;
      });
    if (foreign) break;
    card = el;
    if (el.name === 'body') break;
    cur = el.parent;
  }
  return card;
}

interface CardData {
  title: string;
  company: string;
  location: string;
  salary?: string;
}

function readCard($: CheerioAPI, g: Group, idOf: Map<Element, string>): CardData | undefined {
  // Title: first meaningful line of the group's link texts (a whole-card link starts with the title).
  let title = '';
  let titleAnchor: Element | undefined;
  for (const a of g.anchors) {
    const line = blockLines($, a).find((l) => !isBadge(l) && !CTA.test(l) && l.length >= 3);
    if (line) {
      title = cleanTitle(line);
      titleAnchor = a;
      break;
    }
  }
  const card = cardOf($, titleAnchor ?? g.anchors[0]!, g.link.id, idOf);
  if (!title) {
    // image-only links: nearest heading / bold text in the card
    const h = $(card)
      .find('h1, h2, h3, h4, strong, b')
      .toArray()
      .map((e) => cleanText($(e).text()))
      .find((t) => t.length >= 3 && !isBadge(t) && !CTA.test(t));
    if (h) title = cleanTitle(h);
  }
  if (!title || title.length > 150) return undefined;

  const lines = blockLines($, card);
  const salary = lines.find((l) => SALARY.test(l) && l.length <= 60);
  const at = lines.findIndex((l) => cleanTitle(l) === title);
  const before = at > 0 ? lines.slice(0, at).filter((l) => !isBadge(l) && l !== salary) : [];
  const after = (at >= 0 ? lines.slice(at + 1) : lines).filter((l) => !isBadge(l) && l !== salary && cleanTitle(l) !== title);

  let company = '';
  let location = '';
  if (g.link.provider === 'Glassdoor') {
    // Glassdoor cards show the company above the title
    company = before.at(-1) ?? '';
    location = looksLikeLocation(after[0] ?? '') ? after[0]! : '';
  } else if (g.link.provider === 'Tanitjobs' && /^[^,]+,\s*[^,]+,\s*Tunisie$/i.test(after[0] ?? '') && !/\s[-–|]\s/.test(after[0]!)) {
    // Tanitjobs: "<title> | <city>", then "<city>, <governorate>, Tunisie", then the company
    title = title.replace(/\s+\|\s+[^|]+$/, '');
    location = after[0]!;
    company = after[1] ?? '';
  } else {
    const first = after[0] ?? '';
    const parts = first.split(/\s+[·•|]\s+/).map(cleanText).filter((p) => p && !isBadge(p));
    if (parts.length >= 2) {
      company = parts[0]!;
      location = parts.slice(1).join(', ');
    } else if (first) {
      company = parts[0] ?? first;
      const next = after[1] ?? '';
      if (looksLikeLocation(next) && !CTA.test(next)) location = next;
      else {
        const dash = /^(.+?)\s+[-–]\s+(.+)$/.exec(company);
        if (dash && looksLikeLocation(dash[2]!)) [company, location] = [dash[1]!, dash[2]!];
      }
    }
  }
  if (company.length > 80 || /[.…!?]$/.test(company)) company = ''; // a snippet, not a name
  if (!company) {
    // LinkedIn/Indeed logos: <img alt="Acme">
    const alt = $(card)
      .find('img[alt]')
      .toArray()
      .map((e) => cleanText($(e).attr('alt') ?? ''))
      .find((t) => t.length >= 2 && t.length <= 60 && !/logo|linkedin|indeed|glassdoor|tanitjobs|keejob|icon|photo|image/i.test(t));
    if (alt) company = alt;
  }
  return { title, company: cleanCompany(company), location: cleanText(location), ...(salary ? { salary } : {}) };
}

function providerLabel(provider: AlertProvider, from: string): string {
  if (provider !== 'generic') return provider;
  const domain = /@([^>\s]+)/.exec(from)?.[1]?.toLowerCase();
  return domain ?? 'unknown sender';
}

function noteFor(provider: AlertProvider, from: string): string {
  if (provider === 'Tanitjobs' || provider === 'Keejob') {
    return `Offre reçue par une alerte e-mail ${provider} (aucune description disponible).`;
  }
  return provider === 'generic'
    ? `From a job alert email (${providerLabel(provider, from)}) (no description available).`
    : `From ${/^[AEIOU]/.test(provider) ? 'an' : 'a'} ${provider} job alert email (no description available).`;
}

/** All jobs found in one alert email. `looksRelevant` gates the generic fallback (any anchor that reads like a dev title). */
export function parseAlertEmail(msg: AlertMessage, looksRelevant: (title: string) => boolean): RawJob[] {
  const $ = load(msg.html ?? '');
  const anchors = $('a[href]').toArray();
  const idOf = new Map<Element, string>();
  const groups = new Map<string, Group>();

  for (const a of anchors) {
    const link = matchJobLink($(a).attr('href') ?? '');
    if (!link) continue;
    idOf.set(a, link.id);
    const g = groups.get(link.id);
    if (g) g.anchors.push(a);
    else groups.set(link.id, { link, anchors: [a] });
  }

  if (groups.size === 0) {
    // Generic fallback: http(s) links whose text reads like a dev job title (2–12 words).
    const candidates: Array<{ a: Element; href: string }> = [];
    for (const a of anchors) {
      const href = ($(a).attr('href') ?? '').trim();
      if (!/^https?:\/\//i.test(href) || NOT_A_JOB_LINK.test(stripQuery(href))) continue;
      const text = cleanTitle($(a).text());
      const words = text.split(/\s+/).filter(Boolean).length;
      if (words < 2 || words > 12 || isBadge(text) || !looksRelevant(text)) continue;
      candidates.push({ a, href });
    }
    const fullsByPath = new Map<string, Set<string>>();
    for (const c of candidates) {
      const k = stripQuery(c.href);
      fullsByPath.set(k, (fullsByPath.get(k) ?? new Set()).add(c.href));
    }
    for (const c of candidates) {
      const id = genericId(c.href, (fullsByPath.get(stripQuery(c.href))?.size ?? 0) > 1);
      idOf.set(c.a, id);
      const g = groups.get(id);
      if (g) g.anchors.push(c.a);
      else groups.set(id, { link: { provider: 'generic', id, url: c.href }, anchors: [c.a] });
    }
  }

  const postedAt = parseDate(msg.date);
  const out: RawJob[] = [];
  for (const g of groups.values()) {
    const card = readCard($, g, idOf);
    if (!card) continue;
    const remote = REMOTE.test(card.location) && !HYBRID.test(card.location);
    out.push({
      source: 'GmailAlert',
      sourceJobId: g.link.id,
      url: g.link.url,
      title: card.title,
      company: card.company,
      location: card.location,
      ...(remote ? { remote: true } : {}),
      ...(postedAt ? { postedAt } : {}),
      ...(card.salary ? { salary: card.salary } : {}),
      descriptionHtml: noteFor(g.link.provider, msg.from),
    });
  }
  return out;
}

// ---------------------------------------------------------------- collector

/** Ids to acknowledge: messages older than ACK_AFTER_DAYS whose thread has no newer (still re-read) message listed. */
export function messagesToAck(messages: AlertMessage[], now: Date): string[] {
  const cutoff = now.getTime() - ACK_AFTER_DAYS * DAY_MS;
  const isOld = (m: AlertMessage) => {
    const d = parseDate(m.date);
    return d !== undefined && d.getTime() < cutoff;
  };
  // Gmail labels whole threads: moving a thread that still holds a recent message would hide that message.
  const freshThreads = new Set(messages.filter((m) => !isOld(m)).map((m) => m.threadId));
  return messages.filter((m) => isOld(m) && !freshThreads.has(m.threadId)).map((m) => m.id);
}

export interface GmailAlertDeps {
  call?: (action: string, payload: object) => Promise<unknown>;
  env?: Record<string, string | undefined>;
  /** The collector context has no dry-run flag: default = "--dry-run" on the command line (scripts/collect, pipeline). */
  isDryRun?: () => boolean;
}

export function createGmailAlertCollector(deps: GmailAlertDeps = {}): Collector {
  const env = deps.env ?? process.env;
  const call = deps.call ?? ((action: string, payload: object) => callAppsScript<object>(action, payload, { env }));
  const isDryRun = deps.isDryRun ?? (() => process.argv.includes('--dry-run'));

  return {
    source: 'GmailAlert',
    enabled: () => appsScriptConfigured(env),
    async collect(ctx) {
      const res = (await call('listAlerts', { maxMessages: LIST_MAX_MESSAGES, days: LIST_DAYS })) as { messages?: unknown };
      if (!Array.isArray(res.messages)) throw new Error('listAlerts returned no messages array');
      const messages = (res.messages as AlertMessage[]).filter((m) => m && typeof m.id === 'string');

      const byId = new Map<string, RawJob>();
      const empty: string[] = [];
      let noCompany = 0;
      for (const m of messages) {
        let jobs: RawJob[];
        try {
          jobs = parseAlertEmail(m, ctx.looksRelevant);
        } catch (err) {
          ctx.warn(`GmailAlert: could not parse "${truncate(m.subject ?? '', 80)}" (${err instanceof Error ? err.message : String(err)})`);
          continue;
        }
        if (jobs.length === 0) empty.push(truncate(cleanText(m.subject ?? '') || '(no subject)', 80));
        for (const j of jobs) {
          const prev = byId.get(j.sourceJobId);
          if (!prev) {
            byId.set(j.sourceJobId, j); // newest email first: keeps the newest copy
            continue;
          }
          if (!prev.company && j.company) prev.company = j.company;
          if (!prev.location && j.location) {
            prev.location = j.location;
            if (j.remote) prev.remote = true;
          }
        }
      }
      for (const j of byId.values()) if (!j.company) noCompany++;
      if (empty.length) {
        const shown = empty.slice(0, 5).map((s) => `"${s}"`).join('; ');
        ctx.warn(`GmailAlert: ${empty.length} email(s) gave no job (parser may need tuning): ${shown}${empty.length > 5 ? '; …' : ''}`);
      }
      if (noCompany) ctx.warn(`GmailAlert: ${noCompany} job(s) without a company name (parser may need tuning)`);

      const ack = messagesToAck(messages, ctx.now);
      if (ack.length && isDryRun()) {
        ctx.warn(`GmailAlert: dry run, ${ack.length} alert email(s) older than ${ACK_AFTER_DAYS} days left in jobs/raw`);
      } else if (ack.length) {
        try {
          await call('ackAlerts', { messageIds: ack });
        } catch (err) {
          ctx.warn(`GmailAlert: could not move old alert emails to jobs/processed (${err instanceof Error ? err.message : String(err)})`);
        }
      }
      return [...byId.values()];
    },
  };
}

export const gmailalert: Collector = createGmailAlertCollector();
