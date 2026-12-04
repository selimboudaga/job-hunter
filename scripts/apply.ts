/**
 * Build apply kits for the scored New jobs (score >= review_threshold) and queue the auto-send emails.
 *   npm run apply:dry -- --limit=5   -> build 5 kits, render the PDFs (layout check), print, write and upload nothing
 *   npm run apply                    -> build up to 40 kits, upload PDFs to Drive, write applications + job statuses
 */
import { lazyPdfRenderer, runApply, type ApplySummary } from '../src/pipeline/apply.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitArg = args.find((a) => a.startsWith('--limit='))?.slice('--limit='.length);
const limit = limitArg === undefined ? undefined : Number(limitArg);
if (limit !== undefined && !(Number.isInteger(limit) && limit >= 0)) {
  console.error(`ERROR: --limit must be a whole number, got "${limitArg}"`);
  process.exit(1);
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function printApply(res: ApplySummary, dry: boolean): void {
  console.log(
    `${dry ? '[DRY RUN] ' : ''}eligible ${res.eligible}, considered ${res.considered}, kits ${res.kits}, queued emails ${res.queued}, PDFs ${res.pdfs}, skipped ${res.skipped}\n`,
  );
  if (res.results.length) {
    console.table(
      res.results.map((r) => ({
        score: r.score,
        channel: r.channel,
        title: cut(r.title, 45),
        company: cut(r.company, 22),
        send_after: r.sendAfter ?? '',
        pdf: r.pdf ? 'yes' : '',
        failed_checks: cut(r.checks.join('; '), 60),
      })),
    );
    const manual = res.results.filter((r) => r.channel === 'manual' && r.manualReasons.length);
    if (manual.length) {
      console.log('\nWhy not auto-sent:');
      for (const r of manual) console.log(`  - ${cut(r.title, 45)} (${cut(r.company, 22)}): ${r.manualReasons.join('; ')}`);
    }
  }
  if (res.forms) {
    const by = Object.entries(res.forms.bySource).map(([k, v]) => `${k} ${v}`).join(', ');
    console.log(`\nForm answers: ${res.forms.filled} filled${by ? ` (${by})` : ''}, ${res.forms.failed} failed, ${res.forms.pending} kit(s) were waiting`);
  }
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
}

async function main(): Promise<void> {
  const pdf = lazyPdfRenderer(async () => (await import('../src/letters/pdf.js')).createPdfRenderer());
  try {
    const res = await runApply(getSheetsClient(), getSheetId(), { dryRun, limit }, { pdf });
    printApply(res, dryRun);
    console.log(dryRun ? '\nDry run: nothing written or uploaded.' : `\nWrote ${res.kits} kit(s), ${res.queued} queued email(s).`);
  } finally {
    await pdf.close();
  }
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  process.exit(1);
});
