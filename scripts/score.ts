/**
 * AI-score the New jobs that have no score yet, and write the scores to the Sheet.
 *   npm run score:dry -- --limit=5   -> score 5 jobs (the AI is called), print, write nothing
 *   npm run score                    -> score up to score_max_jobs_per_run jobs and write them
 */
import { runScoring, SCORE_BANDS, type ScoringSummary } from '../src/pipeline/score.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitArg = args.find((a) => a.startsWith('--limit='))?.slice('--limit='.length);
const limit = limitArg === undefined ? undefined : Number(limitArg);
if (limit !== undefined && !(Number.isInteger(limit) && limit >= 0)) {
  console.error(`ERROR: --limit must be a whole number, got "${limitArg}"`);
  process.exit(1);
}

function printScoring(res: ScoringSummary, dry: boolean): void {
  console.log(`${dry ? '[DRY RUN] ' : ''}pending ${res.pending}, considered ${res.considered}, scored ${res.scored}, failed ${res.failed}, skipped ${res.skipped}\n`);
  if (res.results.length) {
    console.table(
      res.results.map((r) => ({
        score: r.score,
        title: r.title.slice(0, 50),
        company: r.company.slice(0, 25),
        reasons: r.reasons.length > 90 ? `${r.reasons.slice(0, 89)}…` : r.reasons,
      })),
    );
  }
  console.log(`\nBy band: ${SCORE_BANDS.map((b) => `${b}: ${res.byBand[b]}`).join(' | ')}`);
  console.log(`Providers: ${Object.entries(res.providers).map(([p, n]) => `${p}: ${n}`).join(' | ')}`);
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
}

async function main(): Promise<void> {
  const res = await runScoring(getSheetsClient(), getSheetId(), { dryRun, limit });
  printScoring(res, dryRun);
  console.log(dryRun ? '\nDry run: nothing written.' : `\nWrote ${res.scored} score(s).`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  process.exit(1);
});
