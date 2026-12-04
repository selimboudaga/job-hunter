/**
 * Drafting step (after the apply step in scripts/pipeline.ts, or scripts/spontaneous.ts): tops up the spontaneous
 * applications waiting for Selim's approval to spontaneous_daily_cap. Each draft is an applications row:
 *   channel 'spontaneous', send_status 'Approval', job_id '', to_email = the company's published recruitment address
 *   (contacts tab, origin 'public'), subject/body from templates/spontaneous.{fr,en}.md, language = cv_variant.
 * Nothing is sent here: Selim approves in the app (Approval -> Pending + send_after), then Apps Script sends.
 */
import { randomUUID } from 'node:crypto';
import type { sheets_v4 } from '@googleapis/sheets';
import type { Contact } from '../letters/types.js';
import { toTunisIso } from '../lib/time.js';
import { loadConfig } from '../sheet/config.js';
import { APPLICATIONS, CONTACTS, JOBS } from '../sheet/schema.js';
import { SheetTable, type RowObject } from '../sheet/table.js';
import { buildSpontaneousEmail } from './letter.js';
import { contactLanguage, isGeneric, keyOf, selectDrafts, type AppRow, type ContactRow, type JobRow, type Skip } from './select.js';

export interface SpontaneousOptions {
  dryRun: boolean;
}

export interface SpontaneousDeps {
  now?: () => Date;
  id?: () => string;
}

export interface DraftResult {
  company: string;
  city: string;
  toEmail: string;
  generic: boolean;
  language: 'en' | 'fr';
  subject: string;
}

export interface SpontaneousSummary {
  waiting: number;
  need: number;
  available: number;
  drafted: DraftResult[];
  skipped: Skip[];
  warnings: string[];
}

const CONTACT_FIELDS = ['company', 'company_key', 'name', 'email', 'role', 'origin', 'last_contacted_at', 'notes', 'website', 'city', 'source_url'] as const;
const APP_FIELDS = ['job_id', 'company', 'company_key', 'to_email', 'channel', 'send_status', 'queued_at', 'sent_at', 'error'] as const;
const JOB_FIELDS = ['company', 'company_key', 'status', 'updated_at'] as const;
const TITLE = { fr: 'Candidature spontanée', en: 'Spontaneous application' } as const;

export async function runSpontaneous(api: sheets_v4.Sheets, spreadsheetId: string, opts: SpontaneousOptions, deps: SpontaneousDeps = {}): Promise<SpontaneousSummary> {
  const now = (deps.now ?? (() => new Date()))();
  const newId = deps.id ?? randomUUID;
  const cfg = await loadConfig(api, spreadsheetId);
  const warnings = [...cfg.warnings];
  const contact: Contact = { phone: cfg.string('contact_phone'), email: cfg.string('contact_email'), linkedinUrl: cfg.string('linkedin_url') };

  const contactsTable = new SheetTable(api, spreadsheetId, CONTACTS);
  const appsTable = new SheetTable(api, spreadsheetId, APPLICATIONS);
  const jobsTable = new SheetTable(api, spreadsheetId, JOBS);
  const [contactsRaw, appsRaw, jobs] = await Promise.all([
    contactsTable.readColumns(['id', ...CONTACT_FIELDS] as const),
    appsTable.readColumns(['id', ...APP_FIELDS] as const),
    jobsTable.readColumns(JOB_FIELDS),
  ]);
  const contacts: ContactRow[] = contactsRaw;
  const apps: AppRow[] = appsRaw;

  const sel = selectDrafts({
    contacts,
    apps,
    jobs: jobs as JobRow[],
    now,
    dailyCap: cfg.number('spontaneous_daily_cap'),
    spontaneousCooldownDays: cfg.number('spontaneous_cooldown_days'),
    companyCooldownDays: cfg.number('company_cooldown_days'),
    blacklist: cfg.list('blacklist_companies'),
  });
  const summary: SpontaneousSummary = { waiting: sel.waiting, need: sel.need, available: sel.available, drafted: [], skipped: sel.skipped, warnings };
  if (sel.picks.length === 0) return summary;

  const queuedAt = toTunisIso(now);
  const rows: RowObject[] = [];
  for (const c of sel.picks) {
    const lang = contactLanguage(c.notes);
    const email = buildSpontaneousEmail({ company: c.company, lang, contact });
    if (email.checks.length) {
      warnings.push(`no draft for ${c.company.trim()} (${c.email.trim()}): ${email.checks.join('; ')}`);
      continue;
    }
    rows.push({
      id: newId(),
      job_id: '',
      company: c.company.trim(),
      company_key: keyOf(c),
      job_title: TITLE[lang],
      to_email: c.email.trim(),
      to_name: c.name.trim(),
      language: lang,
      cv_variant: lang,
      subject: email.subject,
      body: email.body,
      cover_letter_file_id: '',
      send_status: 'Approval',
      queued_at: queuedAt,
      send_after: '',
      channel: 'spontaneous',
      apply_url: c.website.trim(),
      checks: '',
    });
    summary.drafted.push({ company: c.company.trim(), city: c.city.trim(), toEmail: c.email.trim(), generic: isGeneric(c), language: lang, subject: email.subject });
  }
  if (!opts.dryRun && rows.length) await appsTable.append(rows);
  return summary;
}
