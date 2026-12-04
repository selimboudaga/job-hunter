/**
 * Imports data/companies_tn.json into the contacts tab (origin 'public'). Idempotent (matched by email).
 *   npx tsx scripts/spontaneous-import.ts --dry-run   -> print what would change
 *   npx tsx scripts/spontaneous-import.ts             -> write
 */
import { importCompanies } from '../src/spontaneous/companies.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';

const dryRun = process.argv.slice(2).includes('--dry-run');

async function main(): Promise<void> {
  const res = await importCompanies(getSheetsClient(), getSheetId(), { dryRun });
  console.log(
    `${dryRun ? '[DRY RUN] ' : ''}companies ${res.total}: added ${res.added}, updated ${res.updated}, unchanged ${res.unchanged}, kept (other origin) ${res.keptOtherOrigin}`,
  );
  for (const p of res.problems) console.warn(`SKIPPED: ${p}`);
  if (dryRun) console.log('\nDry run: nothing written.');
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  process.exit(1);
});
