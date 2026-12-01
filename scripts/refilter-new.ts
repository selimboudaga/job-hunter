/**
 * Re-apply the current rule filter to jobs still in status New, after changing filter settings in the config tab.
 * New jobs keep their description, so they are judged in place (unlike Filtered ones: see `npm run recheck`).
 * Jobs that now fail a rule become Filtered with the reason; nothing else changes.
 *
 *   npm run refilter -- --dry-run   -> list what would be filtered
 *   npm run refilter                -> apply
 *
 * Never touches jobs in another status or New jobs where you wrote notes.
 */
import type { RawJob } from '../src/collectors/types.js';
import { nowTunisIso } from '../src/lib/time.js';
import { buildFilter } from '../src/pipeline/filter.js';
import { companyKey, requiredYears, type NormalizedJob } from '../src/pipeline/normalize.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';
import { loadConfig } from '../src/sheet/config.js';
import { JOBS, type JobLanguage, type RemoteEligibility, type RoleCategory, type Seniority, type Source, type WorkMode } from '../src/sheet/schema.js';
import { SheetTable, type RowObject } from '../src/sheet/table.js';

const dryRun = process.argv.includes('--dry-run');

async function main(): Promise<void> {
  const api = getSheetsClient();
  const spreadsheetId = getSheetId();
  const filter = buildFilter(await loadConfig(api, spreadsheetId));
  const table = new SheetTable(api, spreadsheetId, JOBS);
  const rows = await table.readColumns([
    'id', 'status', 'notes', 'source', 'source_job_id', 'url', 'title', 'company', 'location_raw', 'city', 'work_mode',
    'remote_eligibility', 'role_category', 'seniority', 'language', 'posted_at', 'description', 'dedupe_key',
  ] as const);

  const now = nowTunisIso();
  const updates = new Map<string, RowObject>();
  for (const r of rows) {
    if (r.status !== 'New' || r.notes.trim()) continue;
    // Rebuild the normalized job from the stored columns (the filter only reads these fields)
    const raw: RawJob = { source: r.source as Source, sourceJobId: r.source_job_id, url: r.url, title: r.title, company: r.company, location: r.location_raw, descriptionHtml: '' };
    const job: NormalizedJob = {
      raw,
      title: r.title,
      company: r.company,
      companyKey: companyKey(r.company),
      dedupeKey: r.dedupe_key,
      locationRaw: r.location_raw,
      city: r.city,
      workMode: (r.work_mode || 'On-site') as WorkMode,
      remoteEligibility: r.remote_eligibility as RemoteEligibility | '',
      roleCategory: (r.role_category || 'Other') as RoleCategory,
      seniority: (r.seniority || 'Unknown') as Seniority,
      language: (r.language || 'en') as JobLanguage,
      postedAt: r.posted_at,
      descriptionText: r.description,
      requiredYears: requiredYears(r.description),
    };
    const reason = filter(job);
    if (!reason) continue;
    updates.set(r.id, { status: 'Filtered', filter_reason: reason, updated_at: now });
    console.log(`  ${reason.padEnd(32)} | ${r.title.slice(0, 60)} | ${r.location_raw.slice(0, 40)}`);
  }

  console.log(`\n${dryRun ? '[DRY RUN] ' : ''}${updates.size} New job(s) now fail the filter.`);
  if (dryRun || updates.size === 0) return;
  const res = await table.updateById(updates);
  console.log(`Moved ${res.updated} job(s) to Filtered.`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
