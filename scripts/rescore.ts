/**
 * Re-score jobs after changing the scoring rubric or profile (src/scoring/*).
 * Normal runs never re-score a job (CLAUDE.md); this deliberate one-off clears the scores so the next
 * `npm run score` scores them again with the current rules.
 *
 *   npm run rescore -- --dry-run    -> show how many jobs would be cleared
 *   npm run rescore                 -> clear scores of all scored jobs still in status New
 *
 * Never touches jobs in another status (Review, Queued, Sent…) or jobs where you wrote notes.
 */
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';
import { JOBS } from '../src/sheet/schema.js';
import { SheetTable, type RowObject } from '../src/sheet/table.js';
import { nowTunisIso } from '../src/lib/time.js';

const dryRun = process.argv.includes('--dry-run');

async function main(): Promise<void> {
  const table = new SheetTable(getSheetsClient(), getSheetId(), JOBS);
  const rows = await table.readColumns(['id', 'status', 'score', 'notes'] as const);
  const targets = rows.filter((r) => r.status === 'New' && r.score.trim() !== '' && !r.notes.trim());
  console.log(`${dryRun ? '[DRY RUN] ' : ''}${targets.length} scored job(s) in status New will be re-scored on the next "npm run score".`);
  if (dryRun || targets.length === 0) return;

  const now = nowTunisIso();
  const cleared: RowObject = { score: '', score_reasons: '', scored_by: '', scored_at: '', updated_at: now };
  const res = await table.updateById(new Map(targets.map((r) => [r.id, cleared])));
  console.log(`Cleared ${res.updated} score(s). Run "npm run score" to score them again.`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
