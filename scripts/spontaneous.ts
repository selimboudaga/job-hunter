/**
 * Spontaneous applications: tops up the drafts waiting for Selim's approval (send_status Approval) to spontaneous_daily_cap.
 *   npx tsx scripts/spontaneous.ts --dry-run   -> print what would be drafted, write nothing
 *   npx tsx scripts/spontaneous.ts             -> write the drafts (applications tab); nothing is ever sent from here
 * Also run by scripts/pipeline.ts after the apply step.
 */
import { runSpontaneous, type SpontaneousSummary } from '../src/spontaneous/run.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';

const dryRun = process.argv.slice(2).includes('--dry-run');

export function printSpontaneous(res: SpontaneousSummary, dry: boolean): void {
  console.log(
    `${dry ? '[DRY RUN] ' : ''}waiting for approval ${res.waiting}, to draft ${res.need}, companies available ${res.available}, drafted ${res.drafted.length}`,
  );
  if (res.drafted.length) {
    console.table(res.drafted.map((d) => ({ company: d.company.slice(0, 30), city: d.city, to: d.toEmail, generic: d.generic ? 'yes' : '', lang: d.language })));
  }
  const reasons = new Map<string, number>();
  for (const s of res.skipped) {
    const r = s.reason.replace(/ \d{4}-\d{2}-\d{2}T[^ ]+/g, '').replace(/\(< \d+ days\)/, '').trim();
    reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  if (reasons.size) console.log(`Skipped: ${[...reasons].map(([r, n]) => `${r} ${n}`).join(' | ')}`);
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
}

async function main(): Promise<void> {
  const res = await runSpontaneous(getSheetsClient(), getSheetId(), { dryRun });
  printSpontaneous(res, dryRun);
  console.log(dryRun ? '\nDry run: nothing written.' : `\nWrote ${res.drafted.length} draft(s) waiting for approval.`);
}

if (process.argv[1] && /spontaneous\.ts$/.test(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(`ERROR: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    process.exit(1);
  });
}
