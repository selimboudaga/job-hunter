import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import type { sheets_v4 } from '@googleapis/sheets';
import { companyKey } from '../pipeline/normalize.js';
import { APPLICATIONS, CONFIG, CONTACTS, JOBS } from '../sheet/schema.js';
import { cleanCompanies, DATA_FILE, entryProblems, importCompanies, loadCompanies, registrableDomain, ROLE_GENERAL, ROLE_RECRUITMENT, type CompanyEntry } from './companies.js';
import { buildSpontaneousEmail } from './letter.js';
import { runSpontaneous } from './run.js';
import { cityTier, contactLanguage, selectDrafts, type AppRow, type ContactRow, type JobRow, type SelectInput } from './select.js';
import { localDay, planSendSlots, type SlotConfig } from './slots.js';

// ---------------------------------------------------------------- fake Sheets API (in-memory grid per tab)

type Cell = string | number | boolean;

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

class FakeSheets {
  readonly tabs = new Map<string, Cell[][]>();
  appendCalls = 0;
  updateCalls = 0;

  private parse(range: string): { grid: Cell[][]; r0: number; r1: number; c0: number; c1: number } {
    const m = /^'([^']+)'!([A-Z]*)(\d*)(?::([A-Z]*)(\d*))?$/.exec(range);
    if (!m) throw new Error(`fake: bad range ${range}`);
    const grid = this.tabs.get(m[1]!);
    if (!grid) throw new Error(`fake: no tab ${m[1]}`);
    const width = Math.max(0, ...grid.map((r) => r.length));
    const [, , cA = '', rA = '', cB = '', rB = ''] = m;
    const c0 = cA ? colIndex(cA) : 0;
    const r0 = rA ? Number(rA) - 1 : 0;
    const c1 = cB ? colIndex(cB) : m[4] === undefined ? c0 : width - 1;
    const r1 = rB ? Number(rB) - 1 : m[4] === undefined && rA ? r0 : grid.length - 1;
    return { grid, r0, r1, c0, c1 };
  }

  private read(range: string, major: string | undefined): Cell[][] {
    const { grid, r0, r1, c0, c1 } = this.parse(range);
    let rows: Cell[][] = [];
    for (let r = r0; r <= r1; r++) {
      const row: Cell[] = [];
      for (let c = c0; c <= c1; c++) row.push(grid[r]?.[c] ?? '');
      rows.push(row);
    }
    if (major === 'COLUMNS') rows = rows.length ? rows[0]!.map((_, c) => rows.map((row) => row[c]!)) : [];
    const trimmed = rows.map((row) => {
      const out = [...row];
      while (out.length && out[out.length - 1] === '') out.pop();
      return out;
    });
    while (trimmed.length && trimmed[trimmed.length - 1]!.length === 0) trimmed.pop();
    return trimmed;
  }

  readonly spreadsheets = {
    values: {
      get: async (p: { range: string; majorDimension?: string }) => ({ data: { values: this.read(p.range, p.majorDimension) } }),
      batchGet: async (p: { ranges: string[]; majorDimension?: string }) => ({
        data: { valueRanges: p.ranges.map((range) => ({ range, values: this.read(range, p.majorDimension) })) },
      }),
      batchUpdate: async (p: { requestBody: sheets_v4.Schema$BatchUpdateValuesRequest }) => {
        this.updateCalls++;
        for (const vr of p.requestBody.data ?? []) {
          const { grid, r0, c0 } = this.parse(vr.range!);
          (vr.values ?? []).forEach((row, dr) => {
            const target = (grid[r0 + dr] ??= []);
            (row as Cell[]).forEach((v, dc) => {
              while (target.length < c0 + dc) target.push('');
              target[c0 + dc] = v;
            });
          });
        }
        return { data: {} };
      },
      append: async (p: { range: string; requestBody: { values: Cell[][] } }) => {
        this.appendCalls++;
        const { grid } = this.parse(p.range);
        grid.push(...p.requestBody.values.map((r) => [...r]));
        return { data: {} };
      },
    },
  };

  get api(): sheets_v4.Sheets {
    return this as unknown as sheets_v4.Sheets;
  }

  setTab(name: string, columns: readonly { name: string }[], rows: Array<Record<string, Cell>>): void {
    const header = columns.map((c) => c.name);
    this.tabs.set(name, [header, ...rows.map((r) => header.map((h) => r[h] ?? ''))]);
  }

  setConfig(values: Record<string, string>): void {
    this.tabs.set('config', [CONFIG.columns.map((c) => c.name), ...Object.entries(values).map(([k, v]) => [k, v, 'string', ''])]);
  }

  rows(tab: string): Array<Record<string, string>> {
    const [header = [], ...rows] = this.tabs.get(tab)!;
    return rows.map((r) => Object.fromEntries(header.map((h, i) => [String(h), String(r[i] ?? '')])));
  }
}

// ---------------------------------------------------------------- fixtures

// Thursday 2026-12-03 10:00 Tunis (09:00 UTC)
const NOW = new Date('2026-12-03T09:00:00Z');
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();

function contact(name: string, extra: Partial<ContactRow> = {}): ContactRow {
  const slug = companyKey(name).replace(/ /g, '');
  return {
    id: `c-${slug}`,
    company: name,
    company_key: companyKey(name),
    name: '',
    email: `rh@${slug}.tn`,
    role: ROLE_RECRUITMENT,
    origin: 'public',
    last_contacted_at: '',
    notes: '',
    website: `https://www.${slug}.tn`,
    city: 'Tunis',
    source_url: `https://www.${slug}.tn/carrieres`,
    ...extra,
  };
}

function app(extra: Partial<AppRow>): AppRow {
  return { id: 'a', job_id: '', company: '', company_key: '', to_email: '', channel: 'spontaneous', send_status: '', queued_at: '', sent_at: '', error: '', ...extra };
}

function input(contacts: ContactRow[], apps: AppRow[] = [], jobs: JobRow[] = [], extra: Partial<SelectInput> = {}): SelectInput {
  return { contacts, apps, jobs, now: NOW, dailyCap: 10, spontaneousCooldownDays: 90, companyCooldownDays: 30, blacklist: [], ...extra };
}

// ---------------------------------------------------------------- selection rules

test('cityTier: Sousse/Monastir first, then Sahel, Tunis area, the rest', () => {
  assert.equal(cityTier('Sousse'), 0);
  assert.equal(cityTier('Technopole de Sousse (Novation City)'), 0);
  assert.equal(cityTier('Monastir'), 0);
  assert.equal(cityTier('Mahdia'), 1);
  assert.equal(cityTier('Tunis (Les Berges du Lac)'), 2);
  assert.equal(cityTier('Ariana – El Ghazala'), 2);
  assert.equal(cityTier('Sfax'), 3);
  assert.equal(cityTier(''), 3);
});

test('contactLanguage: French unless the notes say lang:en', () => {
  assert.equal(contactLanguage(''), 'fr');
  assert.equal(contactLanguage('Java shop · lang:en'), 'en');
  assert.equal(contactLanguage('English website'), 'fr');
});

test('selectDrafts tops up to the cap, one per company, Sousse first, recruitment address before general', () => {
  const contacts = [
    contact('Tunis Soft'),
    contact('Sfax Dev', { city: 'Sfax' }),
    contact('Sousse Generic', { city: 'Sousse', role: ROLE_GENERAL, email: 'contact@soussegeneric.tn' }),
    contact('Sousse HR', { city: 'Sousse' }),
    contact('Sousse HR', { id: 'dup', city: 'Sousse', email: 'jobs@soussehr.tn' }), // same company twice
    contact('Manual One', { origin: 'manual' }), // only origin public is drafted
    contact('Bad Email', { email: 'not-an-email' }),
  ];
  const waitingApp = app({ company: 'Old Co', send_status: 'Approval', queued_at: iso(NOW.getTime() - DAY) });
  const sel = selectDrafts(input(contacts, [waitingApp], [], { dailyCap: 4 }));
  assert.equal(sel.waiting, 1);
  assert.equal(sel.need, 3);
  assert.deepEqual(sel.picks.map((c) => c.company), ['Sousse HR', 'Sousse Generic', 'Tunis Soft']);
  assert.equal(sel.picks[0]!.email, 'rh@soussehr.tn');
  assert.equal(sel.available, 4);

  const full = selectDrafts(input(contacts, Array.from({ length: 10 }, (_, i) => app({ company: `W${i}`, send_status: 'Approval' }))));
  assert.equal(full.need, 0);
  assert.deepEqual(full.picks, []);
});

test('selectDrafts skips companies in flight, in cooldown, applied to, contacted, blacklisted; bounced addresses', () => {
  const now = NOW.getTime();
  const contacts = [
    contact('InFlight'),
    contact('Pending Firm'),
    contact('Skipped Recently'),
    contact('Skipped Long Ago'),
    contact('Job Sent'),
    contact('Job Sent Old'),
    contact('Interviewing'),
    contact('Contacted'),
    contact('Black Listed'),
    contact('Bounced', { email: 'rh@bounced.tn' }),
    contact('Bounced', { id: 'b2', email: 'jobs@bounced.tn' }),
    contact('Other Brand', { email: 'careers@samedomain.tn' }),
  ];
  const apps = [
    app({ company: 'InFlight', send_status: 'Approval' }),
    app({ company: 'Pending Firm', send_status: 'Pending', queued_at: iso(now - 200 * DAY) }),
    app({ company: 'Skipped Recently', send_status: 'Cancelled', queued_at: iso(now - 10 * DAY) }),
    app({ company: 'Skipped Long Ago', send_status: 'Cancelled', queued_at: iso(now - 120 * DAY) }),
    app({ job_id: 'j1', channel: 'email', company: 'Job Sent', send_status: 'Sent', sent_at: iso(now - 5 * DAY) }),
    app({ job_id: 'j2', channel: 'email', company: 'Job Sent Old', send_status: 'Sent', sent_at: iso(now - 45 * DAY) }),
    app({ company: 'Bounced', to_email: 'rh@bounced.tn', send_status: 'Sent', queued_at: iso(now - 101 * DAY), sent_at: iso(now - 100 * DAY), error: 'bounced: no such user' }),
    // another spontaneous row under a different company name but the same email domain
    app({ company: 'Same Domain', to_email: 'rh@samedomain.tn', send_status: 'Sent', sent_at: iso(now - 3 * DAY) }),
  ];
  const jobs: JobRow[] = [{ company: 'Interviewing', company_key: '', status: 'Interview', updated_at: iso(now - 300 * DAY) }];
  contacts[7]!.last_contacted_at = iso(now - 20 * DAY);
  const sel = selectDrafts(input(contacts, apps, jobs, { blacklist: ['Black Listed'] }));
  assert.deepEqual(sel.picks.map((c) => `${c.company} ${c.email}`), ['Skipped Long Ago rh@skippedlongago.tn', 'Job Sent Old rh@jobsentold.tn', 'Bounced jobs@bounced.tn']);
  const reasons = Object.fromEntries(sel.skipped.map((s) => [`${s.company} ${s.email}`, s.reason]));
  assert.match(reasons['InFlight rh@inflight.tn']!, /waiting for approval/);
  assert.match(reasons['Pending Firm rh@pendingfirm.tn']!, /queued/);
  assert.match(reasons['Skipped Recently rh@skippedrecently.tn']!, /Cancelled/);
  assert.match(reasons['Job Sent rh@jobsent.tn']!, /applied via a job/);
  assert.match(reasons['Interviewing rh@interviewing.tn']!, /Interview/);
  assert.match(reasons['Contacted rh@contacted.tn']!, /emailed/);
  assert.equal(reasons['Black Listed rh@blacklisted.tn'], 'blacklisted company');
  assert.equal(reasons['Bounced rh@bounced.tn'], 'address bounced before');
  assert.match(reasons['Other Brand careers@samedomain.tn']!, /spontaneous application Sent/);
});

// ---------------------------------------------------------------- send slots (approve)

const SLOT_CFG: SlotConfig = {
  businessHoursStart: '09:00',
  businessHoursEnd: '17:00',
  businessDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  delayMinMinutes: 5,
  delayMaxMinutes: 45,
  dailyCap: 3,
  timeZone: 'Africa/Tunis',
};

function tunisMinutes(d: Date): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tunis', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d).split(':').map(Number);
  return h! * 60 + m!;
}

test('planSendSlots: ascending, in business hours on weekdays, at most dailyCap per local day', () => {
  // Thursday 16:30 Tunis
  const now = new Date('2026-12-03T15:30:00Z');
  let r = 0;
  const random = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const slots = planSendSlots(now, 8, SLOT_CFG, new Map([['2026-12-04', 1]]), random);
  assert.equal(slots.length, 8);
  const perDay = new Map<string, number>();
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i]!;
    if (i) assert.ok(s.getTime() > slots[i - 1]!.getTime(), 'ascending');
    assert.ok(s.getTime() > now.getTime());
    assert.equal(s.getMilliseconds(), 0);
    const min = tunisMinutes(s);
    assert.ok(min >= 9 * 60 && min < 17 * 60, `in business hours: ${s.toISOString()}`);
    const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Tunis', weekday: 'short' }).format(s);
    assert.ok(!['Sat', 'Sun'].includes(wd), `weekday: ${s.toISOString()}`);
    const day = localDay(s.getTime(), 'Africa/Tunis');
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  // Thursday: 16:30 + 5..45 min may still fit before 17:00 (max 3); Friday already had 1 taken -> max 2 more
  assert.ok((perDay.get('2026-12-03') ?? 0) <= 3);
  assert.ok((perDay.get('2026-12-04') ?? 0) <= 2);
  assert.ok(!perDay.has('2026-12-05') && !perDay.has('2026-12-06'), 'weekend skipped');
  assert.ok([...perDay.values()].every((n) => n <= 3));
});

test('planSendSlots: before opening hours -> after 09:00 + delay; respects notBefore', () => {
  const now = new Date('2026-12-03T05:00:00Z'); // 06:00 Tunis
  const [a] = planSendSlots(now, 1, SLOT_CFG, new Map(), () => 0);
  assert.equal(a!.toISOString(), '2026-12-03T08:05:00.000Z'); // 09:05 Tunis
  const notBefore = new Date('2026-12-03T12:00:00Z');
  const [b] = planSendSlots(now, 1, SLOT_CFG, new Map(), () => 1, notBefore);
  assert.equal(b!.toISOString(), '2026-12-03T12:45:00.000Z');
});

// ---------------------------------------------------------------- email text

const CONTACT = { phone: '+216 93 390 222', email: 'selim@example.com', linkedinUrl: 'linkedin.com/in/selim' };

test('buildSpontaneousEmail fills every variable (fr and en), no checks failed', () => {
  for (const lang of ['fr', 'en'] as const) {
    const e = buildSpontaneousEmail({ company: 'Acme Software', lang, contact: CONTACT });
    assert.deepEqual(e.checks, [], lang);
    assert.doesNotMatch(e.subject + e.body, /\{\{|\}\}/);
    assert.match(e.body, /\+216 93 390 222/);
    assert.match(e.body, /linkedin\.com\/in\/selim/);
    // Selim's own text, verbatim (2026-12-04)
    assert.equal(e.subject, lang === 'fr' ? 'Candidature spontanée – Développeur Full-Stack' : 'Spontaneous Application – Full-Stack Developer');
    assert.match(e.body, lang === 'fr' ? /^Bonjour,\n\nJe me permets de vous contacter/ : /^Hello,\n\nI’m reaching out/);
    assert.match(e.body, lang === 'fr' ? /Curieux, autonome et toujours motivé à apprendre/ : /I'm curious, eager to learn/);
    assert.match(e.body, lang === 'fr' ? /Bien cordialement,\nSelim Boudagga\n/ : /Best regards,\nSelim Boudagga\n/);
    assert.doesNotMatch(e.subject + e.body, /Sousse|Monastir|based in|basé à/i, 'no location (Selim 2026-12-04)');
  }
});

test('buildSpontaneousEmail: a company named after a city is not a location mention', () => {
  assert.deepEqual(buildSpontaneousEmail({ company: 'Sousse Soft', lang: 'fr', contact: CONTACT }).checks, []);
});

test('buildSpontaneousEmail reports missing data instead of drafting', () => {
  const e = buildSpontaneousEmail({ company: '  ', lang: 'fr', contact: { ...CONTACT, phone: '' } });
  assert.ok(e.checks.includes('company is empty'));
  assert.ok(e.checks.includes('contact phone is empty'));
});

// ---------------------------------------------------------------- drafting run (Sheet I/O)

function seed(contacts: ContactRow[], apps: Array<Record<string, Cell>> = [], config: Record<string, string> = {}): FakeSheets {
  const f = new FakeSheets();
  f.setConfig({ spontaneous_daily_cap: '2', ...config });
  f.setTab('contacts', CONTACTS.columns, contacts as unknown as Array<Record<string, Cell>>);
  f.setTab('applications', APPLICATIONS.columns, apps);
  f.setTab('jobs', JOBS.columns, []);
  return f;
}

test('runSpontaneous writes Approval drafts (never Pending), once per company, and tops up only to the cap', async () => {
  const f = seed([contact('Alpha Soft', { city: 'Sousse' }), contact('Beta Labs', { notes: 'lang:en' }), contact('Gamma IT')]);
  let n = 0;
  const deps = { now: () => NOW, id: () => `id-${++n}` };

  const dry = await runSpontaneous(f.api, 'sheet', { dryRun: true }, deps);
  assert.equal(dry.drafted.length, 2);
  assert.equal(f.appendCalls, 0, 'dry run writes nothing');

  const res = await runSpontaneous(f.api, 'sheet', { dryRun: false }, deps);
  assert.deepEqual(res.drafted.map((d) => d.company), ['Alpha Soft', 'Beta Labs']);
  const rows = f.rows('applications');
  assert.equal(rows.length, 2);
  const [a, b] = rows;
  assert.equal(a!.send_status, 'Approval');
  assert.equal(a!.channel, 'spontaneous');
  assert.equal(a!.job_id, '');
  assert.equal(a!.send_after, '');
  assert.equal(a!.to_email, 'rh@alphasoft.tn');
  assert.equal(a!.company_key, 'alphasoft');
  assert.equal(a!.language, 'fr');
  assert.equal(a!.cv_variant, 'fr');
  assert.equal(a!.job_title, 'Candidature spontanée');
  assert.equal(a!.queued_at, '2026-12-03T10:00:00+01:00');
  assert.match(a!.subject ?? '', /Candidature spontanée/);
  assert.match(a!.body ?? '', /^Bonjour,/);
  assert.match(b!.body ?? '', /^Hello,/);
  assert.equal(b!.language, 'en');
  assert.equal(b!.job_title, 'Spontaneous application');
  assert.ok(rows.every((r) => r.send_status !== 'Pending'));

  // cap reached: nothing more
  const again = await runSpontaneous(f.api, 'sheet', { dryRun: false }, deps);
  assert.equal(again.waiting, 2);
  assert.equal(again.drafted.length, 0);
  assert.equal(f.rows('applications').length, 2);
});

test('runSpontaneous: a draft whose checks fail is not written', async () => {
  const f = seed([contact('Alpha Soft')], [], { contact_phone: '' });
  const res = await runSpontaneous(f.api, 'sheet', { dryRun: false }, { now: () => NOW, id: () => 'x' });
  assert.equal(res.drafted.length, 0);
  assert.equal(f.rows('applications').length, 0);
  assert.ok(res.warnings.some((w) => /contact phone is empty/.test(w)));
});

// ---------------------------------------------------------------- company list import

const ENTRY: CompanyEntry = {
  name: 'Acme Software SARL',
  website: 'https://www.acme.com.tn',
  city: 'Sousse',
  email: 'rh@acme.com.tn',
  source_url: 'https://careers.acme.com.tn/rejoignez-nous',
  generic: false,
  note: 'Java / Angular',
};

test('registrableDomain and entryProblems', () => {
  assert.equal(registrableDomain('careers.acme.com.tn'), 'acme.com.tn');
  assert.equal(registrableDomain('www.acme.tn'), 'acme.tn');
  assert.equal(registrableDomain('jobs.acme.io'), 'acme.io');
  assert.deepEqual(entryProblems(ENTRY), []);
  assert.match(entryProblems({ ...ENTRY, source_url: 'https://www.tanitjobs.com/acme' }).join(), /not on the company website/);
  assert.match(entryProblems({ ...ENTRY, email: 'rh(at)acme.tn' }).join(), /invalid email/);
  assert.match(entryProblems({ ...ENTRY, city: '' }).join(), /city missing/);
});

test('cleanCompanies drops duplicates by company key and by email', () => {
  const { entries, problems } = cleanCompanies([ENTRY, { ...ENTRY, name: 'ACME Software', email: 'jobs@acme.com.tn' }, { ...ENTRY, name: 'Other', email: 'RH@acme.com.tn' }]);
  assert.equal(entries.length, 1);
  assert.equal(problems.length, 2);
});

test('importCompanies appends new public contacts, refreshes public ones, never touches other origins', async () => {
  const file = new URL('./__companies_test.json', import.meta.url);
  const { writeFileSync, rmSync } = await import('node:fs');
  writeFileSync(
    file,
    JSON.stringify({
      companies: [
        ENTRY,
        { ...ENTRY, name: 'Beta', email: 'jobs@beta.tn', website: 'https://beta.tn', source_url: 'https://beta.tn/contact', generic: true, language: 'en' },
        { ...ENTRY, name: 'Gamma', email: 'hr@gamma.tn', website: 'https://gamma.tn', source_url: 'https://gamma.tn/jobs' },
      ],
    }),
  );
  try {
    const f = seed([contact('Gamma', { id: 'g', email: 'HR@gamma.tn', origin: 'manual', notes: 'kept' })]);
    let n = 0;
    const res = await importCompanies(f.api, 'sheet', { dryRun: false, file }, () => `n${++n}`);
    assert.deepEqual({ ...res, problems: res.problems.length }, { total: 3, added: 2, updated: 0, unchanged: 0, keptOtherOrigin: 1, problems: 0 });
    const rows = f.rows('contacts');
    const beta = rows.find((r) => r.email === 'jobs@beta.tn')!;
    assert.equal(beta.origin, 'public');
    assert.equal(beta.role, ROLE_GENERAL);
    assert.equal(beta.notes, 'Java / Angular · lang:en');
    assert.equal(beta.company_key, 'beta');
    assert.equal(rows.find((r) => r.id === 'g')!.notes, 'kept');

    const again = await importCompanies(f.api, 'sheet', { dryRun: false, file }, () => 'never');
    assert.equal(again.added, 0);
    assert.equal(again.unchanged, 2);
    assert.equal(f.rows('contacts').length, 3);
  } finally {
    rmSync(file, { force: true });
  }
});

// ---------------------------------------------------------------- the real data file

test('data/companies_tn.json: every entry valid, no duplicate company or email, source on the company site', { skip: !existsSync(DATA_FILE) }, () => {
  const list = loadCompanies();
  const { entries, problems } = cleanCompanies(list);
  assert.deepEqual(problems, []);
  assert.ok(entries.length >= 10, `${entries.length} companies`); // only verified addresses: the list grows slowly
  for (const e of entries) {
    assert.doesNotMatch(e.email, /@(gmail|yahoo|hotmail|outlook)\./i, e.name);
    assert.doesNotMatch(e.email, /^(stage|stages|internship|pfe|noreply|no-reply)@/i, e.name);
  }
});
