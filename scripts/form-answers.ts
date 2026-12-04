/**
 * Prepare application-form answers for the apply kits that have none yet (applications channel manual, send_status
 * Manual), and write applications.form_answers / form_source.
 *   npx tsx scripts/form-answers.ts --dry-run --limit=3    -> read the forms, write the answers, print them, write nothing
 *   npx tsx scripts/form-answers.ts                         -> all kits without answers (limit 100)
 *   npx tsx scripts/form-answers.ts --ids=<appId>,<appId> --force   -> redo these kits
 *   --json=<file>  also saves the full result as JSON
 */
import { writeFileSync } from 'node:fs';
import { fillMissingFormAnswers } from '../src/forms/fill.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';

const args = process.argv.slice(2);
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');
const quiet = args.includes('--quiet');
const limitArg = arg('limit');
const limit = limitArg === undefined ? 100 : Number(limitArg);
if (!(Number.isInteger(limit) && limit >= 0)) {
  console.error(`ERROR: --limit must be a whole number, got "${limitArg}"`);
  process.exit(1);
}
const ids = arg('ids')?.split(',').map((s) => s.trim()).filter(Boolean);
const jsonOut = arg('json');

async function main(): Promise<void> {
  const res = await fillMissingFormAnswers(getSheetsClient(), getSheetId(), { dryRun, limit, ids, force }, { log: (m) => console.log(m) });
  console.log(`\n${dryRun ? '[DRY RUN] ' : ''}kits needing answers ${res.pending}, filled ${res.filled}, failed ${res.failed}`);
  console.log(`by source: ${Object.entries(res.bySource).map(([k, v]) => `${k} ${v}`).join(', ') || '-'}`);
  for (const it of res.items) {
    console.log(`\n=== ${it.title} (${it.company}) [${it.source ?? 'FAILED'}] app ${it.appId}`);
    if (it.error) console.log(`  ERROR: ${it.error}`);
    if (quiet) continue;
    for (const a of it.answers ?? []) {
      console.log(`  - ${a.required ? '*' : ' '} [${a.kind}] ${a.label}`);
      if (a.answer) console.log(`      ${a.answer.replace(/\n/g, '\n      ')}`);
      if (a.note) console.log(`      (note: ${a.note})`);
    }
  }
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(res, null, 2));
  console.log(dryRun ? '\nDry run: nothing written.' : `\nWrote form answers for ${res.filled} kit(s).`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exit(1);
});
