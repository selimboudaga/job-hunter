/**
 * GET /api/insights: charts and stats over the whole jobs / applications tabs. Pure (takes a SheetStore), tested in
 * insights.test.ts. Reads only short columns (one batchGet): never `description` or other long text.
 */
import { CONFIG_DEFAULTS, WORK_MODES } from '../../../src/sheet/schema';
import { toTunisIso } from '../../../src/lib/time';
import type { Insights, JobStatus } from '../types';
import { findApp, indexApps, s, scoreOf, statusOf, time } from './jobs';
import type { ReadResult, SheetStore } from './sheetCore';

const JOB_COLS = [
  'created_at', 'status', 'source', 'score', 'work_mode', 'remote_eligibility', 'filter_reason', 'application_id',
] as const;
const APP_COLS = ['job_id', 'send_status', 'sent_at', 'last_reply_at', 'queued_at'] as const;

export const DAILY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const TUNIS_OFFSET_MS = 60 * 60 * 1000; // UTC+01:00, no daylight saving
const REPLIED_STATUSES: readonly JobStatus[] = ['Replied', 'Interview', 'Offer'];
const WORK_MODE_ORDER = ['Remote', 'Hybrid', 'On-site', 'Unknown'] as const;
type ModeLabel = (typeof WORK_MODE_ORDER)[number];

/** 'YYYY-MM-DD' of the Tunis day containing this instant. */
export function tunisDay(ms: number): string {
  return new Date(ms + TUNIS_OFFSET_MS).toISOString().slice(0, 10);
}

function dayOf(v: string): string | undefined {
  const t = time(v);
  return Number.isNaN(t) ? undefined : tunisDay(t);
}

/**
 * Groups rule-filter reasons (src/pipeline/filter.ts) into categories: quoted terms stripped
 * ('title contains "senior"' -> 'title contains', 'role outside targets ("qa")' -> 'role outside targets'),
 * one bucket for every place ('on-site in Paris' -> 'on-site outside accepted locations') and every year count.
 */
export function normalizeFilterReason(reason: string): string {
  let r = reason
    .replace(/\(\s*"[^"]*"\s*\)/g, '')
    .replace(/"[^"]*"/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const place = /^(on-site|hybrid|remote)? ?in .+$/i.exec(r);
  if (place) r = `${(place[1] || 'job').toLowerCase()} outside accepted locations`;
  if (/^requires \d+\+ years$/i.test(r)) r = 'requires 5+ years';
  return r;
}

function configNumber(read: ReadResult, key: string): number {
  const fallback = Number(CONFIG_DEFAULTS.find((c) => c.key === key)?.value ?? Number.NaN);
  const raw = s(read.config!.rows.find((r) => r.key === key), 'value');
  const n = raw === '' ? Number.NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function countDesc<K extends string>(m: Map<K, number>): Array<[K, number]> {
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const bump = <K>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);

export async function getInsights(store: SheetStore, nowMs = Date.now()): Promise<Insights> {
  const read = await store.read({ jobs: JOB_COLS, applications: APP_COLS, config: ['value'] });
  const jobs = read.jobs!.rows;
  const apps = read.applications!.rows;
  const idx = indexApps(apps);

  // last 30 Tunis days, oldest first, zero-filled
  const daily = Array.from({ length: DAILY_DAYS }, (_, i) => ({
    date: tunisDay(nowMs - (DAILY_DAYS - 1 - i) * DAY_MS),
    collected: 0,
    passed: 0,
    kits: 0,
    applied: 0,
  }));
  const dayIdx = new Map(daily.map((d, i) => [d.date, i]));
  const dayRow = (v: string) => {
    const d = dayOf(v);
    return d === undefined ? undefined : daily[dayIdx.get(d) ?? -1];
  };

  const scoreBuckets = Array.from({ length: 10 }, (_, i) => ({ from: i * 10, to: i === 9 ? 100 : i * 10 + 9, count: 0 }));
  const sources = new Map<string, { collected: number; passed: number; kits: number; scoreSum: number; scored: number }>();
  const modes = new Map<ModeLabel, number>(WORK_MODE_ORDER.map((m) => [m, 0]));
  const eligibility = new Map<string, number>();
  const reasons = new Map<string, number>();
  const repliedJobs = new Set<string>();
  const appliedJobs = new Set<string>();

  let passed = 0;
  let scored = 0;
  let kits = 0;
  let interviews = 0;
  let offers = 0;

  for (const job of jobs) {
    const status = statusOf(job);
    const isPassed = status !== '' && status !== 'Filtered';
    const hasKit = Boolean(findApp(job, idx));
    const score = scoreOf(job);
    const day = dayRow(s(job, 'created_at'));

    const srcName = s(job, 'source') || 'Unknown';
    let src = sources.get(srcName);
    if (!src) sources.set(srcName, (src = { collected: 0, passed: 0, kits: 0, scoreSum: 0, scored: 0 }));
    src.collected++;
    if (day) day.collected++;

    if (isPassed) {
      passed++;
      src.passed++;
      if (day) day.passed++;
      const mode = s(job, 'work_mode');
      bump(modes, (WORK_MODES as readonly string[]).includes(mode) ? (mode as ModeLabel) : 'Unknown');
    }
    if (status === 'Filtered') {
      const reason = normalizeFilterReason(s(job, 'filter_reason'));
      if (reason) bump(reasons, reason);
    }
    if (hasKit) {
      kits++;
      src.kits++;
      if (day) day.kits++;
    }
    if (score !== null) {
      scored++;
      src.scored++;
      src.scoreSum += score;
      scoreBuckets[Math.min(9, Math.max(0, Math.floor(score / 10)))]!.count++;
      bump(eligibility, s(job, 'remote_eligibility') || 'Unknown');
    }
    if (status === 'Interview' || status === 'Offer') interviews++;
    if (status === 'Offer') offers++;
    if (REPLIED_STATUSES.includes(status as JobStatus)) repliedJobs.add(job.id!);
    // A job marked applied without a kit has no Sent application row: count it from its status.
    if (status === 'Sent' || status === 'Followed-up' || REPLIED_STATUSES.includes(status as JobStatus)) appliedJobs.add(job.id!);
  }

  for (const app of apps) {
    if (s(app, 'send_status') !== 'Sent') continue; // DryRun / Pending / Manual kits are not applications
    const key = s(app, 'job_id') || `application:${app.id}`;
    appliedJobs.add(key);
    const day = dayRow(s(app, 'sent_at'));
    if (day) day.applied++;
    if (s(app, 'last_reply_at')) repliedJobs.add(key);
  }
  const applied = appliedJobs.size;
  const replied = repliedJobs.size;

  return {
    generatedAt: toTunisIso(new Date(nowMs)),
    thresholds: { review: configNumber(read, 'review_threshold'), autoSend: configNumber(read, 'score_threshold') },
    totals: {
      collected: jobs.length,
      passed,
      scored,
      kits,
      applied,
      replied,
      interviews,
      offers,
      // a job marked Interview without a sent application counts as a reply: cap at 100 %
      responseRate: applied ? Math.min(1, replied / applied) : 0,
    },
    funnel: [
      { stage: 'Collected', count: jobs.length },
      { stage: 'Passed filter', count: passed },
      { stage: 'Scored by AI', count: scored },
      { stage: 'Apply kit', count: kits },
      { stage: 'Applied', count: applied },
      { stage: 'Replied', count: replied },
      { stage: 'Interview', count: interviews },
    ],
    daily,
    scoreBuckets,
    bySource: [...sources]
      .map(([source, v]) => ({
        source,
        collected: v.collected,
        passed: v.passed,
        kits: v.kits,
        avgScore: v.scored ? Math.round((v.scoreSum / v.scored) * 10) / 10 : null,
      }))
      .sort((a, b) => b.passed - a.passed || b.collected - a.collected || a.source.localeCompare(b.source)),
    workMode: WORK_MODE_ORDER.map((mode) => ({ mode, count: modes.get(mode) ?? 0 })),
    eligibility: countDesc(eligibility).map(([label, count]) => ({ label, count })),
    filterReasons: countDesc(reasons).slice(0, 8).map(([reason, count]) => ({ reason, count })),
  };
}
