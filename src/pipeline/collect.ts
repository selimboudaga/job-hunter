import { randomUUID } from 'node:crypto';
import type { sheets_v4 } from '@googleapis/sheets';
import { COLLECTORS } from '../collectors/index.js';
import type { CollectContext, Collector, RawJob } from '../collectors/types.js';
import { truncate } from '../lib/text.js';
import { nowTunisIso } from '../lib/time.js';
import { loadConfig } from '../sheet/config.js';
import { JOBS, SOURCE_HEALTH, type JobStatus, type Source } from '../sheet/schema.js';
import { SheetTable, type RowObject } from '../sheet/table.js';
import { buildFilter, buildTitlePrefilter } from './filter.js';
import { normalize, type NormalizedJob } from './normalize.js';

const DESCRIPTION_MAX = 20_000;

export interface CollectOptions {
  dryRun: boolean;
  sources?: string[]; // lowercase source names; all if empty
}

export interface SourceReport {
  source: Source;
  fetched: number;
  newAfterDedupe: number;
  passedFilter: number;
  durationMs: number;
  error: string;
  zeroStreak: number;
  alert: boolean;
}

export interface CollectResult {
  runId: string;
  reports: SourceReport[];
  newJobs: Array<{ job: NormalizedJob; status: JobStatus; reason?: string }>;
  warnings: string[];
}

function jobRow(job: NormalizedJob, status: JobStatus, reason: string | undefined, now: string): RowObject {
  const r = job.raw;
  return {
    id: randomUUID(),
    created_at: now,
    updated_at: now,
    status,
    source: r.source,
    source_job_id: r.sourceJobId,
    url: r.url,
    dedupe_key: job.dedupeKey,
    title: job.title,
    company: job.company,
    company_key: job.companyKey,
    location_raw: job.locationRaw,
    city: job.city,
    work_mode: job.workMode,
    remote_eligibility: job.remoteEligibility,
    role_category: job.roleCategory,
    seniority: job.seniority,
    posted_at: job.postedAt,
    salary: r.salary ?? '',
    language: job.language,
    // Filtered jobs keep their metadata and reason but not the text (keeps the Sheet small)
    description: status === 'Filtered' ? '' : truncate(job.descriptionText, DESCRIPTION_MAX),
    filter_reason: reason ?? '',
  };
}

async function runCollector(c: Collector, ctx: CollectContext): Promise<{ jobs: RawJob[]; error: string; durationMs: number }> {
  const t0 = Date.now();
  try {
    return { jobs: await c.collect(ctx), error: '', durationMs: Date.now() - t0 };
  } catch (err) {
    return { jobs: [], error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - t0 };
  }
}

export async function collect(api: sheets_v4.Sheets, spreadsheetId: string, opts: CollectOptions): Promise<CollectResult> {
  const runId = randomUUID();
  const cfg = await loadConfig(api, spreadsheetId);
  const filter = buildFilter(cfg);
  const jobsTable = new SheetTable(api, spreadsheetId, JOBS);
  const healthTable = new SheetTable(api, spreadsheetId, SOURCE_HEALTH);

  // what the Sheet already knows (only the columns needed)
  const [existing, health] = await Promise.all([
    jobsTable.readColumns(['source', 'source_job_id', 'dedupe_key'] as const),
    healthTable.readColumns(['source', 'zero_streak'] as const),
  ]);
  const seenIds = new Set(existing.map((r) => `${r.source}|${r.source_job_id}`));
  const seenKeys = new Set(existing.map((r) => r.dedupe_key).filter(Boolean));
  const lastStreak = new Map<string, number>();
  for (const h of health) lastStreak.set(h.source, Number(h.zero_streak) || 0); // later rows win

  const warnings = [...cfg.warnings];
  const named = (c: Collector) => opts.sources?.includes(c.source.toLowerCase()) ?? false;
  const collectors = COLLECTORS.filter((c) => {
    if (opts.sources?.length && !named(c)) return false;
    if (c.enabled && !c.enabled()) {
      warnings.push(`${c.source} skipped: not configured (missing API key?)`);
      return false;
    }
    if (c.configured && !c.configured(cfg)) return false; // e.g. empty watchlist: nothing to check
    if (c.costly && opts.dryRun && !named(c)) {
      warnings.push(`${c.source} skipped in dry run to save its quota (add --sources=${c.source.toLowerCase()} to include it)`);
      return false;
    }
    return true;
  });
  const looksRelevant = buildTitlePrefilter(cfg);
  const knownIds = new Set(seenIds); // snapshot of the Sheet before this run
  const ctx: CollectContext = {
    cfg,
    now: new Date(),
    warn: (m) => warnings.push(m),
    isKnown: (source, id) => knownIds.has(`${source}|${id}`),
    looksRelevant,
  };
  const results = await Promise.all(collectors.map(async (c) => ({ c, ...(await runCollector(c, ctx)) })));

  const now = nowTunisIso();
  const alertAfter = cfg.number('zero_alert_streak');
  const reports: SourceReport[] = [];
  const newJobs: CollectResult['newJobs'] = [];

  for (const { c, jobs, error, durationMs } of results) {
    let fresh = 0;
    let passed = 0;
    let broken = 0;
    let brokenWhy = '';
    for (const raw of jobs) {
      const idKey = `${raw.source}|${raw.sourceJobId}`;
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
      let job: NormalizedJob;
      try {
        job = normalize(raw);
      } catch (err) {
        broken++;
        brokenWhy ||= err instanceof Error ? err.message : String(err);
        continue;
      }
      if (seenKeys.has(job.dedupeKey)) continue; // same job already found on another source
      seenKeys.add(job.dedupeKey);
      fresh++;
      const reason = filter(job);
      if (!reason) passed++;
      newJobs.push({ job, status: reason ? 'Filtered' : 'New', reason });
    }
    const zeroStreak = jobs.length === 0 ? (lastStreak.get(c.source) ?? 0) + 1 : 0;
    const errors = [error, broken ? `${broken} posting(s) could not be read (first: ${brokenWhy.slice(0, 160)})` : ''].filter(Boolean).join('; ');
    reports.push({
      source: c.source,
      fetched: jobs.length,
      newAfterDedupe: fresh,
      passedFilter: passed,
      durationMs,
      error: errors,
      zeroStreak,
      alert: zeroStreak >= alertAfter,
    });
  }

  if (!opts.dryRun) {
    await jobsTable.append(newJobs.map((n) => jobRow(n.job, n.status, n.reason, now)));
    await healthTable.append(
      reports.map((r) => ({
        id: randomUUID(),
        run_id: runId,
        run_at: now,
        source: r.source,
        fetched: r.fetched,
        new_after_dedupe: r.newAfterDedupe,
        passed_filter: r.passedFilter,
        scored: 0, // AI scoring comes in build step 3
        duration_ms: r.durationMs,
        error: r.error,
        zero_streak: r.zeroStreak,
        alert: r.alert,
      })),
    );
  }
  return { runId, reports, newJobs, warnings };
}
