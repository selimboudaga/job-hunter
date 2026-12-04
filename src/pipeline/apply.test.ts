import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { sheets_v4 } from '@googleapis/sheets';
import type { FillOptions, FillSummary } from '../forms/fill.js';
import type { BuildLetters, DriveUploader, LetterInput, LetterOutput, PdfRenderer } from '../letters/types.js';
import { APPLICATIONS, CONFIG, JOBS } from '../sheet/schema.js';
import { lazyPdfRenderer, nextSendSlot, pdfFileName, resolveTimeZone, runApply, type ApplyDeps, type SendWindow } from './apply.js';

// ---------------------------------------------------------------- fake Sheets API (in-memory grid per tab)

type Cell = string | number | boolean;

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

class FakeSheets {
  readonly tabs = new Map<string, Cell[][]>();
  readonly batchUpdates: sheets_v4.Schema$BatchUpdateValuesRequest[] = [];
  readonly appends: Array<{ range: string; values: Cell[][] }> = [];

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
        this.batchUpdates.push(p.requestBody);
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
        this.appends.push({ range: p.range, values: p.requestBody.values });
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

  rows(tab: string): Array<Record<string, Cell>> {
    const [header = [], ...rows] = this.tabs.get(tab)!;
    return rows.map((r) => Object.fromEntries(header.map((h, i) => [String(h), r[i] ?? ''])));
  }

  job(id: string): Record<string, Cell> {
    const row = this.rows('jobs').find((r) => r.id === id);
    assert.ok(row, `row ${id} exists`);
    return row;
  }

  appFor(jobId: string): Record<string, Cell> {
    const row = this.rows('applications').find((r) => r.job_id === jobId);
    assert.ok(row, `application for ${jobId} exists`);
    return row;
  }
}

// ---------------------------------------------------------------- fixtures

// Tuesday 2026-12-01 10:00 Tunis (09:00 UTC)
const NOW = new Date('2026-12-01T09:00:00Z');

/** A job that passes every auto-send rule. */
function emailJob(id: string, extra: Record<string, Cell> = {}): Record<string, Cell> {
  return {
    id,
    status: 'New',
    score: 80,
    title: `Junior Node Developer ${id}`,
    company: `Company ${id}`,
    company_key: `company ${id}`,
    source: 'Keejob',
    url: `https://jobs.example/${id}`,
    work_mode: 'On-site',
    city: 'Sousse',
    location_raw: 'Sousse, Tunisie',
    description: 'NestJS React',
    language: 'en',
    apply_method: 'email',
    hr_email: `hr@${id}.example`,
    hr_name: 'Ms Ben Ali',
    needs_cover_letter: false,
    company_timezone: 'Africa/Tunis',
    fit_focus: 'backend services in TypeScript',
    proof_1_id: 'p1',
    proof_2_id: 'p2',
    greeting: 'Dear Hiring Manager,',
    salutation: '',
    updated_at: '2026-11-30T10:00:00+01:00',
    ...extra,
  };
}

function seed(jobs: Array<Record<string, Cell>>, apps: Array<Record<string, Cell>> = [], config: Record<string, string> = {}): FakeSheets {
  const f = new FakeSheets();
  f.setConfig(config);
  f.setTab('jobs', JOBS.columns, jobs);
  f.setTab('applications', APPLICATIONS.columns, apps);
  return f;
}

interface Fakes {
  deps: ApplyDeps;
  builds: LetterInput[];
  renders: string[];
  uploads: Array<{ fileName: string; size: number }>;
  closed: { n: number };
}

function fakes(opts: { failChecks?: (i: LetterInput) => string[]; uploaderAvailable?: boolean; pages?: (html: string) => number; noUploader?: boolean } = {}): Fakes {
  const builds: LetterInput[] = [];
  const renders: string[] = [];
  const uploads: Array<{ fileName: string; size: number }> = [];
  const closed = { n: 0 };
  const buildLetters: BuildLetters = (input) => {
    builds.push(input);
    const failures = opts.failChecks?.(input) ?? [];
    const out: LetterOutput = {
      lang: input.job.language,
      jobTitle: `${input.job.title} (clean)`,
      emailSubject: `Application – ${input.job.title}`,
      emailBody: `Body for ${input.job.company}${input.attachCoverLetter ? ' + cover letter' : ''}`,
      coverLetterSubject: `Subject ${input.job.title}`,
      coverLetterText: `Letter text ${input.job.company}`,
      coverLetterHtml: `<html>${input.job.id}</html>`,
      checks: { ok: failures.length === 0, failures },
    };
    return out;
  };
  const pdf: PdfRenderer = {
    render: async (html) => {
      renders.push(html);
      return new TextEncoder().encode(`%PDF ${html}`);
    },
    close: async () => {
      closed.n++;
    },
  };
  const uploader: DriveUploader = {
    available: () => opts.uploaderAvailable ?? true,
    upload: async (fileName, bytes) => {
      uploads.push({ fileName, size: bytes.length });
      return { fileId: `file-${uploads.length}`, url: `https://drive.example/file-${uploads.length}` };
    },
  };
  const pageCount = (bytes: Uint8Array) => opts.pages?.(new TextDecoder().decode(bytes)) ?? 1;
  const deps: ApplyDeps = { buildLetters, pdf, pageCount, now: () => NOW, random: () => 0.5, fillForms: async () => NO_FORMS };
  if (!opts.noUploader) deps.uploader = uploader;
  else deps.uploader = { available: () => false, upload: async () => assert.fail('must not upload') };
  return { deps, builds, renders, uploads, closed };
}

const NO_FORMS: FillSummary = { pending: 0, filled: 0, failed: 0, items: [], bySource: {}, warnings: [] };

const result = (res: Awaited<ReturnType<typeof runApply>>, id: string) => {
  const r = res.results.find((x) => x.jobId === id);
  assert.ok(r, `result for ${id}`);
  return r;
};

// ---------------------------------------------------------------- selection

test('runApply selects New jobs with score >= review_threshold and no application, best score first, limited', async () => {
  const f = seed(
    [
      emailJob('low', { score: 49 }),
      emailJob('edge', { score: 50 }),
      emailJob('top', { score: 95 }),
      emailJob('mid', { score: 70 }),
      emailJob('unscored', { score: '' }),
      emailJob('review', { status: 'Review', score: 90 }),
      emailJob('has-app', { score: 90 }),
      emailJob('has-app-id', { score: 90, application_id: 'x' }),
    ],
    [{ id: 'a1', job_id: 'has-app', company_key: 'zzz', send_status: 'Manual', queued_at: '2026-11-01T10:00:00+01:00' }],
  );
  const { deps, builds } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: true, limit: 2 }, deps);
  assert.equal(res.eligible, 3);
  assert.equal(res.considered, 2);
  assert.equal(res.skipped, 1);
  assert.deepEqual(builds.map((b) => b.job.id), ['top', 'mid']);
  assert.deepEqual(res.results.map((r) => r.jobId), ['top', 'mid']);
});

test('runApply with nothing eligible loads nothing and writes nothing', async () => {
  const f = seed([emailJob('low', { score: 10 })]);
  const res = await runApply(f.api, 'sheet', { dryRun: false }, { now: () => NOW, buildLetters: () => assert.fail('no build'), fillForms: async () => NO_FORMS });
  assert.equal(res.considered, 0);
  assert.equal(f.appends.length, 0);
  assert.equal(f.batchUpdates.length, 0);
});

// ---------------------------------------------------------------- email vs manual

test('runApply: a job passing every rule is queued as email, with rows written in one append + one update', async () => {
  const f = seed([emailJob('ok'), emailJob('portal', { apply_method: 'portal', score: 60 })]);
  const { deps, renders, uploads, builds } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: false }, deps);

  assert.equal(res.kits, 2);
  assert.equal(res.queued, 1);
  assert.equal(f.appends.length, 1);
  assert.equal(f.appends[0]!.values.length, 2);
  assert.equal(f.batchUpdates.length, 1);

  const ok = result(res, 'ok');
  assert.equal(ok.channel, 'email');
  assert.equal(ok.status, 'Queued');
  assert.deepEqual(ok.manualReasons, []);
  // Tue 10:00 Tunis + 2h + 25 min (random 0.5 of 5..45) = 12:25 Tunis
  assert.equal(ok.sendAfter, '2026-12-01T12:25:00+01:00');
  assert.equal(builds.find((b) => b.job.id === 'ok')!.attachCoverLetter, false);

  const app = f.appFor('ok');
  assert.match(String(app.id), /^[0-9a-f-]{36}$/);
  assert.equal(app.company, 'Company ok');
  assert.equal(app.company_key, 'company ok');
  assert.equal(app.job_title, 'Junior Node Developer ok (clean)');
  assert.equal(app.to_email, 'hr@ok.example');
  assert.equal(app.to_name, 'Ms Ben Ali');
  assert.equal(app.language, 'en');
  assert.equal(app.cv_variant, 'en');
  assert.equal(app.subject, 'Application – Junior Node Developer ok');
  assert.equal(app.body, 'Body for Company ok');
  assert.equal(app.cover_letter_file_id, ''); // email without cover letter: no PDF
  assert.equal(app.send_status, 'Pending');
  assert.equal(app.queued_at, '2026-12-01T10:00:00+01:00');
  assert.equal(app.send_after, '2026-12-01T12:25:00+01:00');
  assert.equal(app.channel, 'email');
  assert.equal(app.apply_url, 'https://jobs.example/ok');
  assert.equal(app.cover_letter_text, 'Letter text Company ok');
  assert.equal(app.checks, '');

  const job = f.job('ok');
  assert.equal(job.status, 'Queued');
  assert.equal(job.application_id, app.id);
  assert.equal(job.updated_at, '2026-12-01T10:00:00+01:00');

  // manual kit: PDF rendered and uploaded
  const pApp = f.appFor('portal');
  assert.equal(pApp.channel, 'manual');
  assert.equal(pApp.send_status, 'Manual');
  assert.equal(pApp.to_email, '');
  assert.equal(pApp.send_after, '');
  assert.equal(pApp.cover_letter_file_id, 'file-1');
  assert.equal(f.job('portal').status, 'Review');
  assert.deepEqual(renders, ['<html>portal</html>']);
  assert.deepEqual(uploads.map((u) => u.fileName), ['Cover letter – Company portal – Junior Node Developer portal (clean).pdf']);
  assert.equal(res.pdfs, 1);
  assert.equal(result(res, 'portal').pdfUrl, 'https://drive.example/file-1');
});

test('runApply: each auto-send rule alone sends the job to manual, with the reason', async () => {
  const cases: Array<[string, Record<string, Cell>, RegExp]> = [
    ['method', { apply_method: 'form' }, /apply method is form/],
    ['nomail', { hr_email: '' }, /no hr_email/],
    ['badmail', { hr_email: 'jobs at x dot com' }, /not a valid address/],
    ['score', { score: 69 }, /score 69 < score_threshold 70/],
    ['tunis', { city: 'Tunis', location_raw: 'Tunis, Tunisie', work_mode: 'Hybrid' }, /Hybrid in Tunis/],
  ];
  const f = seed([...cases.map(([id, extra]) => emailJob(id, extra)), emailJob('remote', { work_mode: 'Remote', city: '', location_raw: 'Worldwide' }), emailJob('monastir', { city: '', location_raw: 'Monastir' })]);
  const { deps } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: true }, deps);
  for (const [id, , re] of cases) {
    const r = result(res, id);
    assert.equal(r.channel, 'manual', id);
    assert.equal(r.status, 'Review', id);
    assert.equal(r.sendAfter, undefined, id);
    assert.ok(r.manualReasons.some((m) => re.test(m)), `${id}: ${r.manualReasons.join(' | ')}`);
    assert.deepEqual(r.checks, [], id); // not a failed check
  }
  assert.equal(result(res, 'remote').channel, 'email');
  assert.equal(result(res, 'monastir').channel, 'email'); // matched in location_raw
});

test('runApply: city match is whole word and accent-insensitive', async () => {
  const f = seed([emailJob('acc', { city: 'SOUSSÉ', location_raw: '' }), emailJob('part', { city: 'Soussemania', location_raw: '' })], [], {});
  const { deps } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: true }, deps);
  assert.equal(result(res, 'acc').channel, 'email');
  assert.equal(result(res, 'part').channel, 'manual');
});

test('runApply: company cooldown from applications (queued/sent) and from job status', async () => {
  const f = seed(
    [
      emailJob('a', { company_key: 'acme' }),
      emailJob('b', { company_key: 'beta' }),
      emailJob('c', { company_key: 'gamma' }),
      emailJob('d', { company_key: 'delta' }),
      emailJob('e', { company_key: 'eps' }),
      emailJob('f', { company_key: 'old' }),
      { id: 'other-g', status: 'Interview', company_key: 'gamma', title: 'Old job', updated_at: '2026-11-20T10:00:00+01:00' },
      { id: 'other-o', status: 'Sent', company_key: 'old', title: 'Ancient job', updated_at: '2026-09-01T10:00:00+01:00' },
      { id: 'other-e', status: 'Rejected', company_key: 'eps', title: 'Rejected job', updated_at: '2026-11-29T10:00:00+01:00' },
    ],
    [
      { id: 'x1', job_id: 'zz1', company_key: 'acme', send_status: 'Sent', queued_at: '2026-11-10T10:00:00+01:00', sent_at: '2026-11-10T12:00:00+01:00' },
      { id: 'x2', job_id: 'zz2', company_key: 'beta', send_status: 'Pending', queued_at: '2026-11-30T10:00:00+01:00' },
      { id: 'x3', job_id: 'zz3', company_key: 'delta', send_status: 'Manual', queued_at: '2026-11-30T10:00:00+01:00' }, // kit only: no cooldown
      { id: 'x4', job_id: 'zz4', company_key: 'old', send_status: 'Sent', queued_at: '2026-10-01T10:00:00+01:00', sent_at: '2026-10-01T12:00:00+01:00' }, // > 30 days
    ],
  );
  const { deps } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: true }, deps);
  assert.match(result(res, 'a').manualReasons.join(), /cooldown \(30 days\): application sent/);
  assert.match(result(res, 'b').manualReasons.join(), /cooldown \(30 days\): application Pending/);
  assert.match(result(res, 'c').manualReasons.join(), /cooldown.*"Old job" is Interview/);
  assert.equal(result(res, 'd').channel, 'email');
  assert.equal(result(res, 'e').channel, 'email'); // Rejected is not an active status
  assert.equal(result(res, 'f').channel, 'email'); // outside the window
});

test('runApply: two email jobs of the same company in one run -> only the best one is emailed', async () => {
  const f = seed([emailJob('one', { company_key: 'same', score: 90 }), emailJob('two', { company_key: 'same', score: 80 })]);
  const { deps } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: true }, deps);
  assert.equal(result(res, 'one').channel, 'email');
  assert.equal(result(res, 'two').channel, 'manual');
  assert.match(result(res, 'two').manualReasons.join(), /queued in this run/);
});

test('runApply: failed letter checks -> manual, failures in the checks column', async () => {
  const f = seed([emailJob('bad', { needs_cover_letter: true })]);
  const { deps, builds } = fakes({ failChecks: (i) => (i.job.id === 'bad' ? ['banned phrase "passionate"', 'fit_focus is 2 words'] : []) });
  const res = await runApply(f.api, 'sheet', { dryRun: false }, deps);
  const r = result(res, 'bad');
  assert.equal(r.channel, 'manual');
  assert.deepEqual(r.checks, ['banned phrase "passionate"', 'fit_focus is 2 words']);
  assert.ok(r.manualReasons.includes('check failed: fit_focus is 2 words'));
  // built for email with the attachment first, rebuilt as a manual kit
  assert.deepEqual(builds.map((b) => b.attachCoverLetter), [true, false]);
  const app = f.appFor('bad');
  assert.equal(app.checks, 'banned phrase "passionate"; fit_focus is 2 words');
  assert.equal(app.send_status, 'Manual');
  assert.equal(app.body, 'Body for Company bad');
  assert.equal(f.job('bad').status, 'Review');
});

test('runApply: email with cover letter attaches the uploaded PDF', async () => {
  const f = seed([emailJob('cl', { needs_cover_letter: true })]);
  const { deps, uploads, builds } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: false }, deps);
  assert.equal(result(res, 'cl').channel, 'email');
  assert.equal(builds[0]!.attachCoverLetter, true);
  assert.equal(uploads.length, 1);
  const app = f.appFor('cl');
  assert.equal(app.cover_letter_file_id, 'file-1');
  assert.equal(app.body, 'Body for Company cl + cover letter');
});

test('runApply: a 2-page cover letter gives no PDF and a warning; email needing it falls back to manual', async () => {
  const f = seed([emailJob('long', { needs_cover_letter: true }), emailJob('manual', { apply_method: 'portal' })]);
  const { deps, uploads } = fakes({ pages: (s) => (s.includes('long') ? 2 : 1) });
  const res = await runApply(f.api, 'sheet', { dryRun: false }, deps);
  const r = result(res, 'long');
  assert.equal(r.channel, 'manual');
  assert.equal(r.pdf, false);
  assert.ok(r.checks.some((c) => /cover letter PDF/.test(c)));
  assert.ok(res.warnings.some((w) => /2 pages, expected 1/.test(w)));
  assert.equal(uploads.length, 1); // only the manual one
  assert.equal(f.appFor('long').cover_letter_file_id, '');
});

test('runApply: missing uploader -> kits without PDF and exactly one warning', async () => {
  const f = seed([emailJob('m1', { apply_method: 'portal' }), emailJob('m2', { apply_method: 'linkedin' }), emailJob('m3', { apply_method: 'form' })]);
  const { deps, renders } = fakes({ noUploader: true });
  const res = await runApply(f.api, 'sheet', { dryRun: false }, deps);
  assert.equal(res.kits, 3);
  assert.equal(res.pdfs, 0);
  assert.equal(renders.length, 3); // still rendered (layout check)
  assert.equal(res.warnings.filter((w) => /uploader/i.test(w)).length, 1);
  assert.ok(f.rows('applications').every((a) => a.cover_letter_file_id === '' && a.send_status === 'Manual'));
  assert.equal(f.rows('applications').length, 3);
});

test('runApply: dry run renders but never uploads and writes nothing', async () => {
  const f = seed([emailJob('e'), emailJob('m', { apply_method: 'portal' }), emailJob('ecl', { needs_cover_letter: true, company_key: 'other' })]);
  const { deps, renders, uploads } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: true }, deps);
  assert.equal(res.kits, 3);
  assert.equal(res.queued, 2);
  assert.equal(res.pdfs, 2); // rendered OK
  assert.equal(renders.length, 2);
  assert.equal(uploads.length, 0);
  assert.equal(f.appends.length, 0);
  assert.equal(f.batchUpdates.length, 0);
  assert.equal(f.job('e').status, 'New');
  assert.equal(result(res, 'ecl').channel, 'email'); // dry run: rendered PDF counts
});

test('runApply: French posting -> fr language and cv_variant', async () => {
  const f = seed([emailJob('fr', { language: 'fr', salutation: 'Madame, Monsieur' })]);
  const { deps, builds } = fakes();
  await runApply(f.api, 'sheet', { dryRun: false }, deps);
  assert.equal(builds[0]!.job.language, 'fr');
  assert.equal(builds[0]!.slots.salutation, 'Madame, Monsieur');
  assert.equal(builds[0]!.contact.phone, '+216 93 390 222');
  assert.equal(f.appFor('fr').language, 'fr');
  assert.equal(f.appFor('fr').cv_variant, 'fr');
});

test('runApply: a builder error skips the job (left New) and the run continues', async () => {
  const f = seed([emailJob('boom', { score: 90 }), emailJob('fine')]);
  const { deps } = fakes();
  const inner = deps.buildLetters!;
  deps.buildLetters = (i) => {
    if (i.job.id === 'boom') throw new Error('unknown proof id');
    return inner(i);
  };
  const res = await runApply(f.api, 'sheet', { dryRun: false }, deps);
  assert.equal(res.kits, 1);
  assert.equal(res.skipped, 1);
  assert.equal(f.job('boom').status, 'New');
  assert.equal(f.job('fine').status, 'Queued');
  assert.ok(res.warnings.some((w) => /unknown proof id/.test(w)));
});

test('runApply: send_after uses the company time zone', async () => {
  // Tue 10:00 Tunis = 09:00 UTC. New York: 04:00 + 2h25 = 06:25 -> 09:00 EST = 14:00 UTC = 15:00 Tunis
  const f = seed([emailJob('ny', { work_mode: 'Remote', company_timezone: 'America/New_York' }), emailJob('bad', { work_mode: 'Remote', company_timezone: 'Not/AZone', company_key: 'k2' })]);
  const { deps } = fakes();
  const res = await runApply(f.api, 'sheet', { dryRun: true }, deps);
  assert.equal(result(res, 'ny').sendAfter, '2026-12-01T15:00:00+01:00');
  assert.equal(result(res, 'bad').sendAfter, '2026-12-01T12:25:00+01:00'); // config timezone
});

test('lazyPdfRenderer launches only on first render and closes once', async () => {
  let made = 0;
  let closed = 0;
  const lazy = lazyPdfRenderer(() => {
    made++;
    return { render: async () => new Uint8Array([1]), close: async () => void closed++ };
  });
  await lazy.close();
  assert.equal(made, 0);
  await lazy.render('a');
  await lazy.render('b');
  assert.equal(made, 1);
  await lazy.close();
  assert.equal(closed, 1);
});

test('pdfFileName strips characters Drive/Windows dislike', () => {
  assert.equal(pdfFileName('A/B: Co', 'Dev "Node" | React?'), 'Cover letter – A B Co – Dev Node React.pdf');
});

// ---------------------------------------------------------------- nextSendSlot

const WINDOW: SendWindow = {
  cancelWindowHours: 2,
  delayMinMinutes: 5,
  delayMaxMinutes: 45,
  businessHoursStart: '09:00',
  businessHoursEnd: '17:00',
  businessDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
};
const iso = (d: Date) => d.toISOString();

test('nextSendSlot: inside business hours = now + cancel window + random delay', () => {
  assert.equal(iso(nextSendSlot(new Date('2026-12-01T09:00:00Z'), WINDOW, 'Africa/Tunis', () => 0)), '2026-12-01T11:05:00.000Z');
  assert.equal(iso(nextSendSlot(new Date('2026-12-01T09:00:00Z'), WINDOW, 'Africa/Tunis', () => 0.5)), '2026-12-01T11:25:00.000Z');
  assert.equal(iso(nextSendSlot(new Date('2026-12-01T09:00:00Z'), WINDOW, 'Africa/Tunis', () => 0.999999)), '2026-12-01T11:45:00.000Z');
});

test('nextSendSlot: before hours -> same day at start', () => {
  // Tue 05:00 Tunis -> 07:25 -> 09:00 Tunis = 08:00 UTC
  assert.equal(iso(nextSendSlot(new Date('2026-12-01T04:00:00Z'), WINDOW, 'Africa/Tunis', () => 0.5)), '2026-12-01T08:00:00.000Z');
});

test('nextSendSlot: after hours -> next business morning', () => {
  // Tue 15:00 Tunis -> 17:25 -> Wed 09:00 Tunis
  assert.equal(iso(nextSendSlot(new Date('2026-12-01T14:00:00Z'), WINDOW, 'Africa/Tunis', () => 0.5)), '2026-12-02T08:00:00.000Z');
  // exactly at end is outside: Tue 14:35 + 2h25 = 17:00
  assert.equal(iso(nextSendSlot(new Date('2026-12-01T13:35:00Z'), WINDOW, 'Africa/Tunis', () => 0.5)), '2026-12-02T08:00:00.000Z');
});

test('nextSendSlot: weekend skipped (Friday evening and Saturday -> Monday)', () => {
  // Fri 2026-12-04 16:00 Tunis
  assert.equal(iso(nextSendSlot(new Date('2026-12-04T15:00:00Z'), WINDOW, 'Africa/Tunis', () => 0)), '2026-12-07T08:00:00.000Z');
  // Sat 2026-12-05 11:00 Tunis
  assert.equal(iso(nextSendSlot(new Date('2026-12-05T10:00:00Z'), WINDOW, 'Africa/Tunis', () => 0)), '2026-12-07T08:00:00.000Z');
  // custom days: Sun-Thu (Gulf style)
  const gulf = { ...WINDOW, businessDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'] };
  // Fri 2026-12-04 12:00 Dubai (08:00 UTC) -> Sun 09:00 Dubai = 05:00 UTC
  assert.equal(iso(nextSendSlot(new Date('2026-12-04T08:00:00Z'), gulf, 'Asia/Dubai', () => 0)), '2026-12-06T05:00:00.000Z');
});

test('nextSendSlot: DST changes in Europe/Paris', () => {
  // Spring forward Sun 2026-03-29. Fri 03-27 17:30 CET (16:30 UTC) -> Mon 03-30 09:00 CEST = 07:00 UTC
  assert.equal(iso(nextSendSlot(new Date('2026-03-27T16:30:00Z'), WINDOW, 'Europe/Paris', () => 0)), '2026-03-30T07:00:00.000Z');
  // Fall back Sun 2026-10-25. Fri 10-23 17:00 CEST (15:00 UTC) -> Mon 10-26 09:00 CET = 08:00 UTC
  assert.equal(iso(nextSendSlot(new Date('2026-10-23T15:00:00Z'), WINDOW, 'Europe/Paris', () => 0)), '2026-10-26T08:00:00.000Z');
  // In hours on a summer day: Tue 2026-07-07 10:00 CEST (08:00 UTC) + 2h05 = 12:05 CEST, unchanged
  assert.equal(iso(nextSendSlot(new Date('2026-07-07T08:00:00Z'), WINDOW, 'Europe/Paris', () => 0)), '2026-07-07T10:05:00.000Z');
  // Before hours in summer: Tue 04:00 CEST (02:00 UTC) -> 06:05 -> 09:00 CEST = 07:00 UTC
  assert.equal(iso(nextSendSlot(new Date('2026-07-07T02:00:00Z'), WINDOW, 'Europe/Paris', () => 0)), '2026-07-07T07:00:00.000Z');
});

test('nextSendSlot: invalid time zone falls back to Africa/Tunis; invalid config falls back to defaults', () => {
  const now = new Date('2026-12-01T14:00:00Z');
  assert.equal(iso(nextSendSlot(now, WINDOW, 'Not/AZone', () => 0.5)), iso(nextSendSlot(now, WINDOW, 'Africa/Tunis', () => 0.5)));
  assert.equal(iso(nextSendSlot(now, WINDOW, '', () => 0.5)), '2026-12-02T08:00:00.000Z');
  const broken = { ...WINDOW, businessHoursStart: 'nine', businessHoursEnd: '25:99', businessDays: ['Funday'] };
  assert.equal(iso(nextSendSlot(now, broken, 'Africa/Tunis', () => 0.5)), '2026-12-02T08:00:00.000Z');
});

test('resolveTimeZone: company zone, else config zone, else Africa/Tunis', () => {
  assert.equal(resolveTimeZone('Europe/Paris', 'Africa/Tunis'), 'Europe/Paris');
  assert.equal(resolveTimeZone(' ', 'Europe/Berlin'), 'Europe/Berlin');
  assert.equal(resolveTimeZone('Paris', 'nope'), 'Africa/Tunis');
});

// ---------------------------------------------------------------- form answers pass

test('runApply: form answers run after the kits are written, not in dry runs, and a failure never blocks the kits', async () => {
  const calls: FillOptions[] = [];
  let appsAtCall = 0;
  const f = seed([emailJob('portal', { apply_method: 'portal', score: 60 })]);
  const { deps } = fakes();
  deps.fillForms = async (_api, _id, o) => {
    calls.push(o);
    appsAtCall = f.rows('applications').length;
    return { pending: 1, filled: 1, failed: 0, items: [], bySource: { standard: 1 }, warnings: [] };
  };
  const res = await runApply(f.api, 'sheet', { dryRun: false }, deps);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { dryRun: false, limit: 12 });
  assert.equal(appsAtCall, 1, 'kit appended before the form pass');
  assert.deepEqual(res.forms, { pending: 1, filled: 1, failed: 0, bySource: { standard: 1 } });

  // dry run: no form pass
  calls.length = 0;
  await runApply(seed([emailJob('p2', { apply_method: 'portal', score: 60 })]).api, 'sheet', { dryRun: true }, deps);
  assert.equal(calls.length, 0);

  // failure: kit still written, warning, retried next run
  const g = seed([emailJob('p3', { apply_method: 'portal', score: 60 })]);
  const failing = fakes().deps;
  failing.fillForms = async () => {
    throw new Error('LLM down');
  };
  const res3 = await runApply(g.api, 'sheet', { dryRun: false }, failing);
  assert.equal(res3.kits, 1);
  assert.equal(g.rows('applications').length, 1);
  assert.ok(res3.warnings.some((w) => /form answers step failed \(LLM down\); retried next run/.test(w)));

  // nothing eligible: the pass still runs (retries earlier kits); formLimit 0 turns it off
  calls.length = 0;
  await runApply(seed([]).api, 'sheet', { dryRun: false }, deps);
  assert.equal(calls.length, 1);
  await runApply(seed([]).api, 'sheet', { dryRun: false, formLimit: 0 }, deps);
  assert.equal(calls.length, 1);
});
