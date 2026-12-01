/**
 * Re-check rejected jobs after changing the filter settings.
 * Rejected (Filtered) jobs do not keep their description, so they cannot be re-judged in place: this command
 * forgets them, and the next `npm run collect` finds them again and judges them with the current rules.
 * Only postings still listed on the job sites come back.
 *
 *   npm run recheck -- --dry-run          -> show what would be forgotten
 *   npm run recheck                       -> Filtered jobs from the last 7 days
 *   npm run recheck -- --days=30
 *   npm run recheck -- --sources=keejob,tanitjobs   -> only jobs from these sources
 *
 * Never touches jobs with another status, or Filtered jobs where you wrote notes.
 * Do not run it while a collection run is in progress.
 */
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';
import { JOBS } from '../src/sheet/schema.js';
import { SheetTable } from '../src/sheet/table.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const days = Number(args.find((a) => a.startsWith('--days='))?.slice('--days='.length) ?? 7);
// e.g. --sources=keejob,tanitjobs : only forget jobs from these sources (JSearch jobs come back slowly: limited quota)
const sources = args
  .find((a) => a.startsWith('--sources='))
  ?.slice('--sources='.length)
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

async function main(): Promise<void> {
  if (!Number.isFinite(days) || days <= 0) throw new Error('--days must be a positive number');
  const table = new SheetTable(getSheetsClient(), getSheetId(), JOBS);
  const rows = await table.readColumns(['id', 'status', 'created_at', 'notes', 'filter_reason', 'source'] as const);
  const since = Date.now() - days * 24 * 3600 * 1000;
  const targets = rows.filter(
    (r) =>
      r.status === 'Filtered' &&
      !r.notes.trim() &&
      Date.parse(r.created_at) >= since &&
      (!sources?.length || sources.includes(r.source.toLowerCase())),
  );

  const byReason = new Map<string, number>();
  for (const r of targets) byReason.set(r.filter_reason, (byReason.get(r.filter_reason) ?? 0) + 1);
  console.log(`${dryRun ? '[DRY RUN] ' : ''}${targets.length} Filtered job(s) from the last ${days} day(s):`);
  for (const [reason, n] of [...byReason].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${String(n).padStart(4)}  ${reason}`);

  if (dryRun) return console.log('\nDry run: nothing deleted.');
  const deleted = await table.deleteByIds(new Set(targets.map((r) => r.id)));
  console.log(`\nForgot ${deleted} job(s). Run "npm run collect" to re-judge them with the current rules.`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
