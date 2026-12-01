/**
 * Collect jobs from all sources, filter them and write them to the Sheet.
 *   npm run collect:dry                      -> fetch + filter, print a report, write nothing
 *   npm run collect                          -> same, and write jobs + source_health
 *   npm run collect:dry -- --sources=jobicy,remotive   -> only some sources
 */
import { collect } from '../src/pipeline/collect.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const sources = args
  .find((a) => a.startsWith('--sources='))
  ?.slice('--sources='.length)
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

async function main(): Promise<void> {
  const res = await collect(getSheetsClient(), getSheetId(), { dryRun, sources });

  console.log(`${dryRun ? '[DRY RUN] ' : ''}run ${res.runId}\n`);
  console.table(
    res.reports.map((r) => ({
      source: r.source,
      fetched: r.fetched,
      new: r.newAfterDedupe,
      passed: r.passedFilter,
      sec: (r.durationMs / 1000).toFixed(1),
      zero_streak: r.zeroStreak,
      alert: r.alert ? 'YES' : '',
      error: r.error.slice(0, 60),
    })),
  );

  const reasons = new Map<string, number>();
  for (const n of res.newJobs) {
    if (!n.reason) continue;
    const key = n.reason.replace(/".*"|\bin .*$/, (m) => (m.startsWith('"') ? '"…"' : 'in …'));
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  console.log('\nFiltered out, by reason:');
  for (const [reason, count] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${String(count).padStart(4)}  ${reason}`);

  const passed = res.newJobs.filter((n) => n.status === 'New');
  console.log(`\nPassed the filter (${passed.length}):`);
  for (const { job } of passed) {
    console.log(`  [${job.raw.source}] ${job.title} | ${job.company} | ${job.workMode}${job.remoteEligibility ? `/${job.remoteEligibility}` : ''} | ${job.seniority} | ${job.locationRaw.slice(0, 40)}`);
  }
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
  console.log(dryRun ? '\nDry run: nothing written.' : `\nWrote ${res.newJobs.length} job(s) and ${res.reports.length} source_health row(s).`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  process.exit(1);
});
