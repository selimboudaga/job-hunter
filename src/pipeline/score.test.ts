import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { sheets_v4 } from '@googleapis/sheets';
import type { CompleteJson } from '../llm/types.js';
import { LLMUnavailableError } from '../llm/types.js';
import type { JobForScoring, JobScore, ScoreBatch } from '../scoring/types.js';
import { CONFIG, JOBS } from '../sheet/schema.js';
import { SheetTable } from '../sheet/table.js';
import { runScoring, scoreBand } from './score.js';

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
    // the API trims trailing empty cells and rows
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
      append: async () => {
        throw new Error('fake: append not expected');
      },
    },
  };

  get api(): sheets_v4.Sheets {
    return this as unknown as sheets_v4.Sheets;
  }

  /** Builds the jobs tab from row objects (header = schema columns). */
  setJobs(rows: Array<Record<string, Cell>>): void {
    const header = JOBS.columns.map((c) => c.name);
    this.tabs.set('jobs', [header, ...rows.map((r) => header.map((h) => r[h] ?? ''))]);
  }

  setConfig(values: Record<string, string>): void {
    this.tabs.set('config', [CONFIG.columns.map((c) => c.name), ...Object.entries(values).map(([k, v]) => [k, v, 'string', ''])]);
  }

  jobsRows(): Array<Record<string, Cell>> {
    const [header = [], ...rows] = this.tabs.get('jobs')!;
    return rows.map((r) => Object.fromEntries(header.map((h, i) => [String(h), r[i] ?? ''])));
  }

  job(id: string): Record<string, Cell> {
    const row = this.jobsRows().find((r) => r.id === id);
    assert.ok(row, `row ${id} exists`);
    return row;
  }
}

// ---------------------------------------------------------------- updateById

function seedThree(): FakeSheets {
  const f = new FakeSheets();
  f.setJobs([
    { id: 'a', status: 'New', title: 'A', company: 'CA', notes: 'keep a' },
    { id: 'b', status: 'New', title: 'B', company: 'CB', notes: 'keep b' },
    { id: 'c', status: 'Review', title: 'C', company: 'CC', notes: 'keep c' },
  ]);
  return f;
}

test('updateById writes only the given cells, in contiguous runs, RAW', async () => {
  const f = seedThree();
  const t = new SheetTable(f.api, 'sheet', JOBS);
  const res = await t.updateById(
    new Map([
      ['b', { score: 80, score_reasons: 'good fit', scored_by: 'claude', updated_at: '2026-12-01T10:00:00+01:00' }],
      ['zzz', { score: 10 }],
    ]),
  );
  assert.deepEqual(res, { updated: 1, missing: ['zzz'] });
  assert.equal(f.batchUpdates.length, 1);
  const req = f.batchUpdates[0]!;
  assert.equal(req.valueInputOption, 'RAW');
  // score, score_reasons, scored_by are adjacent -> one range; updated_at is separate
  assert.equal(req.data!.length, 2);
  assert.ok(req.data!.every((d) => /!([A-Z]+)3:([A-Z]+)3$/.test(d.range!)), 'row 3 = second data row');
  const b = f.job('b');
  assert.equal(b.score, 80);
  assert.equal(b.score_reasons, 'good fit');
  assert.equal(b.scored_by, 'claude');
  assert.equal(b.updated_at, '2026-12-01T10:00:00+01:00');
  assert.equal(b.title, 'B');
  assert.equal(b.notes, 'keep b');
  assert.equal(f.job('a').score, '');
  assert.equal(f.job('c').score, '');
});

test('updateById finds rows by id at call time (rows reordered after the header was read)', async () => {
  const f = seedThree();
  const t = new SheetTable(f.api, 'sheet', JOBS);
  await t.header();
  const grid = f.tabs.get('jobs')!;
  grid.splice(1, 3, grid[3]!, grid[1]!, grid[2]!); // c, a, b
  await t.updateById(new Map([['a', { notes: 'changed' }]]));
  assert.equal(f.job('a').notes, 'changed');
  assert.equal(f.job('a').title, 'A');
  assert.equal(f.job('b').notes, 'keep b');
  assert.equal(f.job('c').notes, 'keep c');
});

test('updateById rejects unknown columns and bad enum values before writing', async () => {
  const f = seedThree();
  const t = new SheetTable(f.api, 'sheet', JOBS);
  await assert.rejects(t.updateById(new Map([['a', { nope: 1 }]])), /Unknown column jobs\.nope/);
  await assert.rejects(t.updateById(new Map([['a', { scored_by: 'gpt' }]])), /Invalid value "gpt"/);
  await assert.rejects(t.updateById(new Map([['a', { id: 'other' }]])), /cannot be changed/);
  assert.equal(f.batchUpdates.length, 0);
});

test('updateById chunks at 500 ranges per call', async () => {
  const f = new FakeSheets();
  f.setJobs(Array.from({ length: 300 }, (_, i) => ({ id: `j${i}`, status: 'New' })));
  const t = new SheetTable(f.api, 'sheet', JOBS);
  // status and score are not adjacent -> 2 ranges per row -> 600 ranges
  const res = await t.updateById(new Map(Array.from({ length: 300 }, (_, i) => [`j${i}`, { status: 'Review', score: i % 101 }])));
  assert.equal(res.updated, 300);
  assert.deepEqual(f.batchUpdates.map((b) => b.data!.length), [500, 100]);
  assert.equal(f.job('j299').status, 'Review');
  assert.equal(f.job('j299').score, 299 % 101);
});

// ---------------------------------------------------------------- runScoring

const complete: CompleteJson = async () => {
  throw new Error('complete must not be called directly by runScoring');
};

function fakeScore(job: JobForScoring, score: number): JobScore {
  return {
    id: job.id,
    score,
    score_reasons: `reasons ${job.id}`,
    remote_eligibility: 'Worldwide',
    apply_method: 'email',
    hr_email: '',
    hr_name: '',
    recommended_channel: 'Apply on the portal',
    language: 'en',
    needs_cover_letter: false,
    fit_focus: 'backend APIs with Node.js',
    proof_1_id: 'p1',
    proof_2_id: 'p2',
    greeting: 'Dear Hiring Manager,',
    salutation: '',
  };
}

function recordingScorer(scoreOf: (j: JobForScoring) => number | undefined = () => 75): { scoreBatch: ScoreBatch; calls: JobForScoring[][] } {
  const calls: JobForScoring[][] = [];
  const scoreBatch: ScoreBatch = async (jobs, deps) => {
    assert.deepEqual(deps.llm.order, ['claude', 'gemini']);
    calls.push(jobs);
    const scores: JobScore[] = [];
    const failed: Array<{ id: string; reason: string }> = [];
    for (const j of jobs) {
      const s = scoreOf(j);
      if (s === undefined) failed.push({ id: j.id, reason: 'invalid item' });
      else scores.push(fakeScore(j, s));
    }
    return { scores, failed, provider: 'claude', model: 'test-model' };
  };
  return { scoreBatch, calls };
}

function seedJobs(n: number, extra: Array<Record<string, Cell>> = []): FakeSheets {
  const f = new FakeSheets();
  f.setConfig({ llm_primary: 'claude', llm_fallback: 'gemini' });
  const day = (i: number) => `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00+01:00`;
  f.setJobs([
    ...Array.from({ length: n }, (_, i) => ({ id: `n${i}`, status: 'New', title: `Job ${i}`, company: `Co ${i}`, url: `https://x/${i}`, posted_at: day(i), description: 'text' })),
    ...extra,
  ]);
  return f;
}

const others: Array<Record<string, Cell>> = [
  { id: 'scored', status: 'New', title: 'Already scored', score: 60, posted_at: '2026-11-30T10:00:00+01:00' },
  { id: 'review', status: 'Review', title: 'Review job', posted_at: '2026-11-30T10:00:00+01:00' },
  { id: 'filtered', status: 'Filtered', title: 'Filtered job', posted_at: '2026-11-30T10:00:00+01:00' },
];

test('runScoring scores only New + unscored jobs, newest first, respecting the limit', async () => {
  const f = seedJobs(5, others);
  const { scoreBatch, calls } = recordingScorer((j) => (j.id === 'n4' ? 90 : 40));
  const res = await runScoring(f.api, 'sheet', { dryRun: false, limit: 3 }, { scoreBatch, complete });
  assert.equal(res.pending, 5);
  assert.equal(res.considered, 3);
  assert.equal(res.scored, 3);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.map((j) => j.id), ['n4', 'n3', 'n2']); // newest posted_at first
  assert.ok(!('status' in calls[0]![0]!) && !('score' in calls[0]![0]!), 'scorer receives JobForScoring only');
  assert.equal(calls[0]![0]!.description, 'text');
  const n4 = f.job('n4');
  assert.equal(n4.score, 90);
  assert.equal(n4.scored_by, 'claude');
  assert.equal(n4.status, 'New'); // the next build step decides Queued / Review
  assert.equal(n4.fit_focus, 'backend APIs with Node.js');
  assert.equal(n4.needs_cover_letter, false);
  assert.match(String(n4.scored_at), /\+01:00$/);
  assert.match(String(n4.updated_at), /\+01:00$/);
  assert.equal(f.job('n0').score, '');
  assert.equal(f.job('scored').score, 60);
  assert.equal(f.job('review').score, '');
  assert.deepEqual(res.byBand, { '85+': 1, '70-84': 0, '50-69': 0, '25-49': 2, '<25': 0 });
  assert.deepEqual(res.providers, { claude: 3, gemini: 0 });
  assert.equal(res.results[0]!.id, 'n4');
  assert.equal(res.results[0]!.url, 'https://x/4');
});

test('runScoring writes after each batch and leaves failed jobs unscored', async () => {
  const f = seedJobs(12);
  const { scoreBatch, calls } = recordingScorer((j) => (j.id === 'n5' ? undefined : 72));
  const res = await runScoring(f.api, 'sheet', { dryRun: false }, { scoreBatch, complete });
  assert.deepEqual(calls.map((c) => c.length), [10, 2]);
  assert.equal(f.batchUpdates.length, 2); // one write per batch
  assert.equal(res.scored, 11);
  assert.equal(res.failed, 1);
  assert.equal(f.job('n5').score, '');
  assert.equal(f.job('n6').score, 72);
  assert.ok(res.warnings.some((w) => w.includes('Job 5')));
});

test('runScoring caps at score_max_jobs_per_run', async () => {
  const f = seedJobs(8);
  f.setConfig({ llm_primary: 'claude', llm_fallback: 'gemini', score_max_jobs_per_run: '4' });
  const { scoreBatch, calls } = recordingScorer();
  const res = await runScoring(f.api, 'sheet', { dryRun: false, limit: 6 }, { scoreBatch, complete });
  assert.equal(res.considered, 4);
  assert.equal(calls[0]!.length, 4);
});

test('runScoring stops early when every provider is unavailable', async () => {
  const f = seedJobs(25);
  let calls = 0;
  const scoreBatch: ScoreBatch = async () => {
    calls++;
    throw new LLMUnavailableError('claude: no token; gemini: no key');
  };
  const res = await runScoring(f.api, 'sheet', { dryRun: false }, { scoreBatch, complete });
  assert.equal(calls, 1);
  assert.equal(res.scored, 0);
  assert.equal(res.failed, 10);
  assert.equal(res.skipped, 15);
  assert.equal(f.batchUpdates.length, 0);
  assert.ok(res.warnings.some((w) => /no AI provider available/.test(w)));
});

test('runScoring continues after one failed batch (other errors)', async () => {
  const f = seedJobs(25);
  let calls = 0;
  const inner = recordingScorer().scoreBatch;
  const scoreBatch: ScoreBatch = async (jobs, deps) => {
    calls++;
    if (calls === 1) throw new Error('bad JSON');
    return inner(jobs, deps);
  };
  const res = await runScoring(f.api, 'sheet', { dryRun: false }, { scoreBatch, complete });
  assert.equal(calls, 3);
  assert.equal(res.failed, 10);
  assert.equal(res.scored, 15);
});

test('runScoring dry run calls the scorer but writes nothing', async () => {
  const f = seedJobs(3);
  const { scoreBatch, calls } = recordingScorer();
  const res = await runScoring(f.api, 'sheet', { dryRun: true }, { scoreBatch, complete });
  assert.equal(calls.length, 1);
  assert.equal(res.scored, 3);
  assert.equal(f.batchUpdates.length, 0);
  assert.equal(f.job('n0').score, '');
});

test('runScoring with nothing to score does not load the AI', async () => {
  const f = seedJobs(0, others);
  const scoreBatch: ScoreBatch = async () => assert.fail('must not be called');
  const res = await runScoring(f.api, 'sheet', { dryRun: false }, { scoreBatch, complete });
  assert.equal(res.considered, 0);
});

test('score bands', () => {
  assert.deepEqual([100, 85, 84, 70, 69, 50, 49, 25, 24, 0].map(scoreBand), ['85+', '85+', '70-84', '70-84', '50-69', '50-69', '25-49', '25-49', '<25', '<25']);
});
