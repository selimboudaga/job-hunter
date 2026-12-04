/**
 * data/companies_tn.json -> contacts tab (origin 'public'). Each entry is a Tunisian software/IT company and the
 * recruitment address it publishes on its OWN website (source_url = that page). Rules for the data file:
 * only addresses the company publishes for applications (rh@, recrutement@, jobs@, careers@…); a general contact
 * address only when no recruitment address is published (generic: true); never guessed, never a person's address,
 * never from a third-party list.
 *
 * Import is idempotent: rows are matched by email (case-insensitive). An existing origin-'public' row is refreshed
 * (company, website, city, source_url, role, notes); rows of other origins are never changed; nothing is deleted.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { sheets_v4 } from '@googleapis/sheets';
import { companyKey } from '../pipeline/normalize.js';
import { CONTACTS } from '../sheet/schema.js';
import { SheetTable, type RowObject } from '../sheet/table.js';
import { EMAIL_RE } from './select.js';

export interface CompanyEntry {
  name: string;
  website: string;
  city: string;
  email: string;
  source_url: string;
  generic: boolean;
  note: string;
  language?: 'fr' | 'en';
}

export interface CompaniesFile {
  companies: CompanyEntry[];
}

export const DATA_FILE = new URL('../../data/companies_tn.json', import.meta.url);
export const ROLE_RECRUITMENT = 'Recruitment address';
export const ROLE_GENERAL = 'General contact (no recruitment address published)';

function host(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/** "a.b.example.com.tn" -> "example.com.tn" (good enough for .tn / .com.tn / .com / .fr…). */
export function registrableDomain(h: string): string {
  const parts = h.toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const second = parts[parts.length - 2]!;
  const n = ['com', 'net', 'org', 'gov', 'edu', 'ens', 'co', 'nat', 'intl', 'info'].includes(second) && parts[parts.length - 1]!.length === 2 ? 3 : 2;
  return parts.slice(-n).join('.');
}

/** Problems with one entry ('' = valid). */
export function entryProblems(e: CompanyEntry): string[] {
  const p: string[] = [];
  if (!e.name?.trim()) p.push('name missing');
  if (!EMAIL_RE.test(e.email?.trim() ?? '')) p.push(`invalid email "${e.email}"`);
  if (!/^https?:\/\//.test(e.website ?? '') || !host(e.website)) p.push('website must be an http(s) URL');
  if (!/^https?:\/\//.test(e.source_url ?? '') || !host(e.source_url)) p.push('source_url must be an http(s) URL');
  else if (host(e.website) && registrableDomain(host(e.source_url)) !== registrableDomain(host(e.website))) {
    p.push(`source_url ${host(e.source_url)} is not on the company website ${host(e.website)}`);
  }
  if (!e.city?.trim()) p.push('city missing');
  if (typeof e.generic !== 'boolean') p.push('generic must be true/false');
  if (e.language && e.language !== 'fr' && e.language !== 'en') p.push('language must be fr or en');
  return p;
}

export function loadCompanies(file: URL | string = DATA_FILE): CompanyEntry[] {
  const data = JSON.parse(readFileSync(file, 'utf8')) as CompaniesFile;
  if (!Array.isArray(data.companies)) throw new Error('companies_tn.json: "companies" must be an array');
  return data.companies;
}

/** Valid entries, one per company_key (first wins) and one per email; the rest reported. */
export function cleanCompanies(list: readonly CompanyEntry[]): { entries: Array<CompanyEntry & { key: string }>; problems: string[] } {
  const problems: string[] = [];
  const keys = new Set<string>();
  const emails = new Set<string>();
  const entries: Array<CompanyEntry & { key: string }> = [];
  for (const e of list) {
    const p = entryProblems(e);
    if (p.length) {
      problems.push(`${e.name || '(no name)'}: ${p.join('; ')}`);
      continue;
    }
    const key = companyKey(e.name);
    const email = e.email.trim().toLowerCase();
    if (keys.has(key)) {
      problems.push(`${e.name}: duplicate company (key ${key})`);
      continue;
    }
    if (emails.has(email)) {
      problems.push(`${e.name}: duplicate email ${email}`);
      continue;
    }
    keys.add(key);
    emails.add(email);
    entries.push({ ...e, key });
  }
  return { entries, problems };
}

function notesFor(e: CompanyEntry): string {
  return [e.note.trim(), e.language === 'en' ? 'lang:en' : ''].filter(Boolean).join(' · ');
}

export interface ImportSummary {
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  keptOtherOrigin: number;
  problems: string[];
}

export async function importCompanies(api: sheets_v4.Sheets, spreadsheetId: string, opts: { dryRun: boolean; file?: URL | string }, newId: () => string = randomUUID): Promise<ImportSummary> {
  const { entries, problems } = cleanCompanies(loadCompanies(opts.file));
  const table = new SheetTable(api, spreadsheetId, CONTACTS);
  const existing = await table.readColumns(['id', 'company', 'company_key', 'email', 'role', 'origin', 'notes', 'website', 'city', 'source_url'] as const);
  const byEmail = new Map(existing.map((r) => [r.email.trim().toLowerCase(), r]));
  const summary: ImportSummary = { total: entries.length, added: 0, updated: 0, unchanged: 0, keptOtherOrigin: 0, problems };
  const appends: RowObject[] = [];
  const updates = new Map<string, RowObject>();
  for (const e of entries) {
    const cells = {
      company: e.name.trim(),
      company_key: e.key,
      role: e.generic ? ROLE_GENERAL : ROLE_RECRUITMENT,
      notes: notesFor(e),
      website: e.website.trim(),
      city: e.city.trim(),
      source_url: e.source_url.trim(),
    };
    const row = byEmail.get(e.email.trim().toLowerCase());
    if (!row) {
      appends.push({ id: newId(), ...cells, name: '', email: e.email.trim(), origin: 'public', first_job_id: '', last_contacted_at: '' });
      summary.added++;
      continue;
    }
    if (row.origin.trim() !== 'public') {
      summary.keptOtherOrigin++;
      continue;
    }
    const changed = Object.fromEntries(Object.entries(cells).filter(([k, v]) => (row as Record<string, string>)[k]?.trim() !== v));
    if (Object.keys(changed).length) {
      updates.set(row.id, changed);
      summary.updated++;
    } else summary.unchanged++;
  }
  if (!opts.dryRun) {
    if (appends.length) await table.append(appends);
    if (updates.size) await table.updateById(updates);
  }
  return summary;
}
