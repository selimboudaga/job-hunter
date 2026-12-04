/**
 * Which companies get a spontaneous-application draft this run (pure; Sheet I/O is in run.ts).
 *
 * Rules (Selim, 2026-12-02): keep up to spontaneous_daily_cap drafts waiting for his approval (send_status Approval);
 * never 2 drafts for the same company; skip a company when
 *   - it already has a spontaneous application in flight (Approval / Pending),
 *   - any spontaneous application to it was drafted or sent within spontaneous_cooldown_days (a skipped draft counts too:
 *     "Skip" means "not this company for now"), or one of its contacts was emailed within that window,
 *   - it was applied to via a job within company_cooldown_days (application sent or queued, or a job in an active status),
 *     or it is interviewing / making an offer (any date),
 *   - it is in blacklist_companies.
 * An address that bounced is never drafted again. Order: Sousse / Monastir first, then the Sahel, Tunis area, the rest;
 * recruitment addresses before general contact addresses; then the contacts-tab order.
 */
import { fold } from '../lib/text.js';
import { parseDate } from '../lib/time.js';
import { companyKey } from '../pipeline/normalize.js';

export interface ContactRow {
  id: string;
  company: string;
  company_key: string;
  name: string;
  email: string;
  role: string;
  origin: string;
  last_contacted_at: string;
  notes: string;
  website: string;
  city: string;
  source_url: string;
}

export interface AppRow {
  id: string;
  job_id: string;
  company: string;
  company_key: string;
  to_email: string;
  channel: string;
  send_status: string;
  queued_at: string;
  sent_at: string;
  error: string;
}

export interface JobRow {
  company: string;
  company_key: string;
  status: string;
  updated_at: string;
}

export interface SelectInput {
  contacts: readonly ContactRow[];
  apps: readonly AppRow[];
  jobs: readonly JobRow[];
  now: Date;
  dailyCap: number;
  spontaneousCooldownDays: number;
  companyCooldownDays: number;
  blacklist: readonly string[];
}

export interface Skip {
  company: string;
  email: string;
  reason: string;
}

export interface Selection {
  /** Drafts already waiting for approval. */
  waiting: number;
  /** Drafts to create (dailyCap - waiting, at least 0). */
  need: number;
  /** Contacts picked, in send-priority order (one per company). */
  picks: ContactRow[];
  /** Eligible public contacts not picked because of a rule (not the ones left over by the cap). */
  skipped: Skip[];
  /** Companies with a valid public contact and no blocking rule (picked or not). */
  available: number;
}

export const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/;
/** Job statuses meaning "applied to this company" (within company_cooldown_days). */
const ACTIVE_JOB = new Set(['Queued', 'Sent', 'Replied', 'Followed-up']);
/** Job statuses blocking spontaneous drafts whatever the date. */
const IN_PROCESS_JOB = new Set(['Interview', 'Offer']);
/** Free mail domains: never used to match companies by domain. */
const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'yahoo.fr', 'hotmail.com', 'hotmail.fr', 'outlook.com', 'outlook.fr', 'live.com', 'live.fr', 'gmx.com', 'icloud.com', 'topnet.tn', 'planet.tn', 'gnet.tn']);

const TIER_SOUSSE = ['sousse', 'monastir', 'sahloul', 'hammam sousse', 'khezama', 'msaken', 'kalaa', 'akouda', 'enfidha', 'novation city', 'skanes'];
const TIER_SAHEL = ['mahdia', 'ksar hellal', 'moknine', 'jemmal', 'ksibet', 'teboulba', 'bekalta', 'kairouan', 'sahel'];
const TIER_TUNIS = ['tunis', 'ariana', 'ben arous', 'manouba', 'la marsa', 'marsa', 'lac', 'charguia', 'ghazala', 'el ghazala', 'megrine', 'rades', 'carthage', 'la goulette', 'menzah', 'mutuelleville', 'montplaisir', 'soukra', 'ennasr', 'boumhel'];

/** 0 Sousse/Monastir, 1 rest of the Sahel, 2 Tunis area, 3 elsewhere. */
export function cityTier(city: string): number {
  const c = fold(city);
  const has = (list: string[]) => list.some((x) => new RegExp(`(?<![a-z])${x}(?![a-z])`).test(c));
  if (has(TIER_SOUSSE)) return 0;
  if (has(TIER_SAHEL)) return 1;
  if (has(TIER_TUNIS)) return 2;
  return 3;
}

/** Recruitment address (rh@, jobs@…) vs general contact address (contact@, info@): see contacts.role. */
export function isGeneric(c: Pick<ContactRow, 'role' | 'notes'>): boolean {
  return /general|generic|g[ée]n[ée]ral/i.test(c.role);
}

/** "lang:en" in the contact notes = email in English; default French (Tunisian companies). */
export function contactLanguage(notes: string): 'en' | 'fr' {
  return /\blang(?:uage)?\s*[:=]\s*en\b/i.test(notes) ? 'en' : 'fr';
}

export function keyOf(row: { company_key: string; company: string }): string {
  return (row.company_key.trim() || companyKey(row.company)).toLowerCase();
}

export function emailDomain(email: string): string {
  const d = email.trim().toLowerCase().split('@')[1] ?? '';
  return FREE_MAIL.has(d) ? '' : d;
}

export function selectDrafts(input: SelectInput): Selection {
  const now = input.now.getTime();
  const spontWindow = now - Math.max(0, input.spontaneousCooldownDays) * 86_400_000;
  const jobWindow = now - Math.max(0, input.companyCooldownDays) * 86_400_000;
  /** Unreadable or missing date = recent (safe side). */
  const within = (iso: string, since: number) => {
    const t = parseDate(iso)?.getTime();
    return t === undefined || t >= since;
  };

  const waiting = input.apps.filter((a) => a.channel.trim() === 'spontaneous' && a.send_status.trim() === 'Approval').length;
  const need = Math.max(0, Math.floor(input.dailyCap) - waiting);

  // ---- blocked company keys and domains (reason first found wins)
  const blockedKey = new Map<string, string>();
  const blockedDomain = new Map<string, string>();
  const block = (key: string, domain: string, reason: string) => {
    if (key && !blockedKey.has(key)) blockedKey.set(key, reason);
    if (domain && !blockedDomain.has(domain)) blockedDomain.set(domain, reason);
  };
  const bounced = new Set<string>();
  for (const a of input.apps) {
    const key = keyOf(a);
    const domain = emailDomain(a.to_email);
    const status = a.send_status.trim();
    if (/^bounced/i.test(a.error.trim()) && a.to_email.trim()) bounced.add(a.to_email.trim().toLowerCase());
    if (a.channel.trim() === 'spontaneous') {
      if (status === 'Approval' || status === 'Pending') block(key, domain, `spontaneous application ${status === 'Approval' ? 'waiting for approval' : 'queued'}`);
      else if (within(a.queued_at, spontWindow) || (a.sent_at.trim() && within(a.sent_at, spontWindow))) {
        block(key, domain, `spontaneous application ${status || 'drafted'} ${a.sent_at.trim() || a.queued_at.trim()} (< ${input.spontaneousCooldownDays} days)`);
      }
      continue;
    }
    // job applications (email / manual)
    const sent = a.sent_at.trim() && status === 'Sent' && within(a.sent_at, jobWindow);
    const queued = status === 'Pending' && within(a.queued_at, jobWindow);
    if (sent || queued) block(key, domain, `applied via a job ${a.sent_at.trim() || a.queued_at.trim()} (< ${input.companyCooldownDays} days)`);
  }
  for (const j of input.jobs) {
    const key = keyOf(j);
    const status = j.status.trim();
    if (IN_PROCESS_JOB.has(status)) block(key, '', `job in ${status}`);
    else if (ACTIVE_JOB.has(status) && within(j.updated_at, jobWindow)) block(key, '', `job ${status} ${j.updated_at.trim()} (< ${input.companyCooldownDays} days)`);
  }
  const contactedKey = new Map<string, string>();
  for (const c of input.contacts) {
    if (c.last_contacted_at.trim() && within(c.last_contacted_at, spontWindow)) {
      const key = keyOf(c);
      if (key && !contactedKey.has(key)) contactedKey.set(key, `emailed ${c.last_contacted_at.trim()} (< ${input.spontaneousCooldownDays} days)`);
    }
  }
  const blacklist = new Set(input.blacklist.flatMap((b) => [companyKey(b), fold(b).replace(/[^a-z0-9]/g, '')]).filter(Boolean));

  // ---- candidates: one per company
  const skipped: Skip[] = [];
  const order = input.contacts
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.origin.trim() === 'public' && EMAIL_RE.test(c.email.trim()))
    .sort((a, b) => cityTier(a.c.city) - cityTier(b.c.city) || Number(isGeneric(a.c)) - Number(isGeneric(b.c)) || a.i - b.i);
  const seen = new Set<string>();
  const available: ContactRow[] = [];
  for (const { c } of order) {
    const key = keyOf(c);
    const email = c.email.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    const reason =
      (blacklist.has(key) || blacklist.has(companyKey(c.company)) ? 'blacklisted company' : undefined) ??
      blockedKey.get(key) ??
      blockedDomain.get(emailDomain(email)) ??
      contactedKey.get(key) ??
      (bounced.has(email) ? 'address bounced before' : undefined);
    if (reason) {
      // a bounced address does not block another address of the same company
      if (reason !== 'address bounced before') seen.add(key);
      skipped.push({ company: c.company.trim(), email, reason });
      continue;
    }
    seen.add(key);
    available.push(c);
  }
  return { waiting, need, picks: available.slice(0, need), skipped, available: available.length };
}
