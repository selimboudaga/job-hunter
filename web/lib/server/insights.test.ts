/** Run from the repo root: node --import tsx --test "web/lib/server/*.test.ts" */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JOBS } from '../../../src/sheet/schema';
import { FakeSheet } from './fakeSheet';
import { colLetter, SheetStore } from './sheetCore';
import { DAILY_DAYS, getInsights, normalizeFilterReason, tunisDay } from './insights';

const NOW = Date.parse('2026-12-01T12:00:00+01:00');

function fixture() {
  return new FakeSheet({
    jobs: [
      // Tunis Dec 1 00:30 = UTC Nov 30 23:30
      { id: 'f1', status: 'Filtered', source: 'Remotive', created_at: '2026-12-01T00:30:00+01:00', filter_reason: 'title contains "senior"', description: 'LONG' },
      { id: 'f2', status: 'Filtered', source: 'Remotive', created_at: '2026-11-30T23:59:00+01:00', filter_reason: 'title contains "staff"' },
      // stored in UTC: Nov 30 23:30Z = Tunis Dec 1 00:30
      { id: 'f3', status: 'Filtered', source: 'Keejob', created_at: '2026-11-30T23:30:00Z', filter_reason: 'role outside targets ("qa")' },
      { id: 'f4', status: 'Filtered', source: 'Keejob', created_at: '2026-10-01T10:00:00+01:00', filter_reason: 'on-site in Paris, France' },
      { id: 'f5', status: 'Filtered', source: 'Keejob', filter_reason: 'requires 7+ years' },
      { id: 'n1', status: 'New', source: 'Remotive', score: 100, work_mode: 'Remote', remote_eligibility: 'Worldwide', created_at: '2026-12-01T10:00:00+01:00' },
      { id: 'n2', status: 'New', source: 'Remotive', score: 0, work_mode: 'Remote', created_at: '2026-11-02T10:00:00+01:00' }, // first day of the window
      { id: 'n3', status: 'New', source: 'Tanitjobs', created_at: '2026-11-01T23:00:00+01:00' }, // day before the window
      { id: 'r1', status: 'Review', source: 'Tanitjobs', score: 75, work_mode: 'Hybrid', remote_eligibility: 'Tunisia', application_id: 'a1', created_at: '2026-11-30T10:00:00+01:00' },
      { id: 's1', status: 'Sent', source: 'Tanitjobs', score: 89, work_mode: 'On-site', remote_eligibility: 'Tunisia', application_id: 'a2', created_at: '2026-11-20T10:00:00+01:00' },
      { id: 'i1', status: 'Interview', source: 'Remotive', score: 90, work_mode: 'Remote', remote_eligibility: 'Worldwide' }, // a3 by job_id
      { id: 'o1', status: 'Offer', source: 'Remotive', score: 65, work_mode: 'Remote', remote_eligibility: 'EMEA' }, // applied without a kit
      { id: 'q1', status: 'Queued', source: 'Remotive', score: 72, work_mode: 'Remote', remote_eligibility: 'Worldwide', application_id: 'a4' },
      { id: 's2', status: 'Followed-up', source: 'Remotive', score: 80, work_mode: 'Remote', remote_eligibility: 'Worldwide', application_id: 'a5' },
      { id: '', status: 'New', source: 'Remotive', score: 50 }, // no id: ignored
    ],
    applications: [
      { id: 'a1', job_id: 'r1', channel: 'manual', send_status: 'Manual' },
      { id: 'a2', job_id: 's1', channel: 'email', send_status: 'Sent', sent_at: '2026-12-01T09:00:00+01:00' },
      { id: 'a3', job_id: 'i1', channel: 'manual', send_status: 'Sent', sent_at: '2026-11-28T23:30:00Z', last_reply_at: '2026-11-30T10:00:00+01:00' },
      { id: 'a4', job_id: 'q1', channel: 'email', send_status: 'DryRun', sent_at: '2026-12-01T08:00:00+01:00' },
      { id: 'a5', job_id: 's2', channel: 'email', send_status: 'Sent', sent_at: '2026-11-25T10:00:00+01:00' },
    ],
    config: [
      { key: 'review_threshold', value: '60', type: 'number' },
      { key: 'score_threshold', value: 'abc', type: 'number' }, // invalid -> schema default 70
    ],
  });
}

test('insights: totals, funnel order, thresholds, response rate', async () => {
  const ins = await getInsights(new SheetStore(fixture()), NOW);
  assert.equal(ins.generatedAt, '2026-12-01T12:00:00+01:00');
  assert.deepEqual(ins.thresholds, { review: 60, autoSend: 70 });
  assert.deepEqual(ins.totals, {
    collected: 14,
    passed: 9,
    scored: 8,
    kits: 5, // r1, s1, i1 (by job_id), q1, s2
    applied: 4, // a2, a3, a5 + o1 (Offer, applied without a kit); DryRun and Manual excluded
    replied: 2, // i1 (reply + Interview), o1 (Offer, no application)
    interviews: 2,
    offers: 1,
    responseRate: 2 / 4,
  });
  assert.deepEqual(ins.funnel, [
    { stage: 'Collected', count: 14 },
    { stage: 'Passed filter', count: 9 },
    { stage: 'Scored by AI', count: 8 },
    { stage: 'Apply kit', count: 5 },
    { stage: 'Applied', count: 4 },
    { stage: 'Replied', count: 2 },
    { stage: 'Interview', count: 2 },
  ]);
});

test('insights: score buckets (100 in 90-100, 0 in 0-9)', async () => {
  const ins = await getInsights(new SheetStore(fixture()), NOW);
  assert.equal(ins.scoreBuckets.length, 10);
  assert.deepEqual(ins.scoreBuckets[0], { from: 0, to: 9, count: 1 });
  assert.deepEqual(ins.scoreBuckets[9], { from: 90, to: 100, count: 2 }); // 90 and 100
  assert.deepEqual(ins.scoreBuckets.map((b) => b.count), [1, 0, 0, 0, 0, 0, 1, 2, 2, 2]);
  assert.deepEqual(ins.scoreBuckets.map((b) => b.to), [9, 19, 29, 39, 49, 59, 69, 79, 89, 100]);
});

test('insights: daily = last 30 Tunis days, zero-filled, oldest first, Tunis day boundary', async () => {
  const ins = await getInsights(new SheetStore(fixture()), NOW);
  assert.equal(ins.daily.length, DAILY_DAYS);
  assert.equal(ins.daily[0]!.date, '2026-11-02');
  assert.equal(ins.daily.at(-1)!.date, '2026-12-01');
  const day = (d: string) => ins.daily.find((x) => x.date === d);
  // f1 (00:30 +01:00), f3 (23:30Z the day before) and n1 are Dec 1 in Tunis; a2 sent Dec 1; a4 DryRun not counted
  assert.deepEqual(day('2026-12-01'), { date: '2026-12-01', collected: 3, passed: 1, kits: 0, applied: 1 });
  assert.deepEqual(day('2026-11-30'), { date: '2026-11-30', collected: 2, passed: 1, kits: 1, applied: 0 }); // f2, r1
  assert.deepEqual(day('2026-11-29'), { date: '2026-11-29', collected: 0, passed: 0, kits: 0, applied: 1 }); // a3 23:30Z
  assert.deepEqual(day('2026-11-02'), { date: '2026-11-02', collected: 1, passed: 1, kits: 0, applied: 0 });
  assert.equal(day('2026-11-01'), undefined); // n3: outside the window
  assert.equal(ins.daily.reduce((n, d) => n + d.collected, 0), 7);
  assert.equal(ins.daily.reduce((n, d) => n + d.applied, 0), 3);
  assert.equal(ins.daily.filter((d) => !d.collected && !d.passed && !d.kits && !d.applied).length, 24); // 6 active days: Nov 2, 20, 25, 29, 30, Dec 1
  // dates are consecutive
  for (let i = 1; i < ins.daily.length; i++) {
    assert.equal(Date.parse(ins.daily[i]!.date) - Date.parse(ins.daily[i - 1]!.date), 86_400_000);
  }
  assert.equal(tunisDay(Date.parse('2026-11-30T23:00:00Z')), '2026-12-01');
  assert.equal(tunisDay(Date.parse('2026-11-30T22:59:59Z')), '2026-11-30');
});

test('insights: by source, work mode, eligibility, filter reasons', async () => {
  const ins = await getInsights(new SheetStore(fixture()), NOW);
  assert.deepEqual(ins.bySource, [
    { source: 'Remotive', collected: 8, passed: 6, kits: 3, avgScore: 67.8 },
    { source: 'Tanitjobs', collected: 3, passed: 3, kits: 2, avgScore: 82 },
    { source: 'Keejob', collected: 3, passed: 0, kits: 0, avgScore: null },
  ]);
  assert.deepEqual(ins.workMode, [
    { mode: 'Remote', count: 6 },
    { mode: 'Hybrid', count: 1 },
    { mode: 'On-site', count: 1 },
    { mode: 'Unknown', count: 1 },
  ]);
  assert.deepEqual(ins.eligibility, [
    { label: 'Worldwide', count: 4 },
    { label: 'Tunisia', count: 2 },
    { label: 'EMEA', count: 1 },
    { label: 'Unknown', count: 1 },
  ]);
  assert.deepEqual(ins.filterReasons, [
    { reason: 'title contains', count: 2 },
    { reason: 'on-site outside accepted locations', count: 1 },
    { reason: 'requires 5+ years', count: 1 },
    { reason: 'role outside targets', count: 1 },
  ]);
});

test('insights: reads only short columns, in one batchGet (+ headers)', async () => {
  const sheet = fixture();
  const ranges: string[] = [];
  const orig = sheet.batchGet.bind(sheet);
  sheet.batchGet = async (r, dim) => {
    ranges.push(...r);
    return orig(r, dim);
  };
  await getInsights(new SheetStore(sheet), NOW);
  assert.equal(sheet.getCalls, 2);
  const descCol = colLetter(JOBS.columns.findIndex((c) => c.name === 'description'));
  assert.ok(!ranges.includes(`'jobs'!${descCol}2:${descCol}`));
  for (const long of ['score_reasons', 'notes']) {
    const L = colLetter(JOBS.columns.findIndex((c) => c.name === long));
    assert.ok(!ranges.includes(`'jobs'!${L}2:${L}`), long);
  }
});

test('insights: empty Sheet -> zeros, responseRate 0, schema default thresholds', async () => {
  const ins = await getInsights(new SheetStore(new FakeSheet()), NOW);
  assert.deepEqual(ins.thresholds, { review: 50, autoSend: 70 });
  assert.equal(ins.totals.applied, 0);
  assert.equal(ins.totals.responseRate, 0);
  assert.deepEqual(ins.funnel.map((f) => f.count), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(ins.daily.length, 30);
  assert.ok(ins.daily.every((d) => d.collected + d.passed + d.kits + d.applied === 0));
  assert.ok(ins.scoreBuckets.every((b) => b.count === 0));
  assert.deepEqual(ins.bySource, []);
  assert.deepEqual(ins.eligibility, []);
  assert.deepEqual(ins.filterReasons, []);
  assert.deepEqual(ins.workMode.map((w) => w.count), [0, 0, 0, 0]);
});

test('insights: a job past Sent without an application counts as applied', async () => {
  const sheet = new FakeSheet({ jobs: [{ id: 'x', status: 'Interview', source: 'Remotive', score: 80 }] });
  const ins = await getInsights(new SheetStore(sheet), NOW);
  assert.equal(ins.totals.applied, 1);
  assert.equal(ins.totals.replied, 1);
  assert.equal(ins.totals.responseRate, 1);
});

test('filter reasons: normalization and top 8', async () => {
  assert.equal(normalizeFilterReason('title contains "senior"'), 'title contains');
  assert.equal(normalizeFilterReason('role outside targets ("qa")'), 'role outside targets');
  assert.equal(normalizeFilterReason('hybrid in Berlin, Germany'), 'hybrid outside accepted locations');
  assert.equal(normalizeFilterReason(' in Paris'), 'job outside accepted locations');
  assert.equal(normalizeFilterReason('requires 6+ years'), 'requires 5+ years');
  assert.equal(normalizeFilterReason('remote: US-only'), 'remote: US-only');
  assert.equal(normalizeFilterReason('internship'), 'internship');
  assert.equal(normalizeFilterReason(''), '');

  const jobs = Array.from({ length: 12 }, (_, i) => ({
    id: `f${i}`,
    status: 'Filtered',
    source: 'Remotive',
    filter_reason: i < 3 ? `title contains "t${i}"` : `reason ${String.fromCharCode(97 + i)}`,
  }));
  jobs.push({ id: 'blank', status: 'Filtered', source: 'Remotive', filter_reason: '' });
  const ins = await getInsights(new SheetStore(new FakeSheet({ jobs })), NOW);
  assert.equal(ins.filterReasons.length, 8);
  assert.deepEqual(ins.filterReasons[0], { reason: 'title contains', count: 3 });
  assert.deepEqual(ins.filterReasons.slice(1).map((r) => r.reason), ['reason d', 'reason e', 'reason f', 'reason g', 'reason h', 'reason i', 'reason j']);
});
