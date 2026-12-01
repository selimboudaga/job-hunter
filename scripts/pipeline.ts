/**
 * Full scheduled run (GitHub Actions): collect -> AI scoring.
 *   npm run pipeline                         -> collect + score, write to the Sheet
 *   npm run pipeline -- --dry-run --limit=5  -> same, write nothing (the AI is still called)
 * A crash in collect still lets scoring run on what the Sheet already has; the run then exits 1.
 * If GITHUB_STEP_SUMMARY is set, a short Markdown report is appended to it.
 */
import { appendFileSync } from 'node:fs';
import { collect, type CollectResult } from '../src/pipeline/collect.js';
import { runScoring, SCORE_BANDS, type ScoringSummary } from '../src/pipeline/score.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitArg = args.find((a) => a.startsWith('--limit='))?.slice('--limit='.length);
const limit = limitArg === undefined ? undefined : Number(limitArg);

const errText = (err: unknown) => (err instanceof Error ? err.stack ?? err.message : String(err));
const errLine = (err: unknown) => (err instanceof Error ? err.message : String(err)).split('\n')[0]!;
const md = (s: string) => s.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');

function printCollect(res: CollectResult): void {
  console.log(`== collect ${dryRun ? '[DRY RUN] ' : ''}run ${res.runId}`);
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
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
}

function printScoring(res: ScoringSummary): void {
  console.log(`\n== scoring ${dryRun ? '[DRY RUN] ' : ''}pending ${res.pending}, considered ${res.considered}, scored ${res.scored}, failed ${res.failed}, skipped ${res.skipped}`);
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
  console.log(`By band: ${SCORE_BANDS.map((b) => `${b}: ${res.byBand[b]}`).join(' | ')}`);
  console.log(`Providers: ${Object.entries(res.providers).map(([p, n]) => `${p}: ${n}`).join(' | ')}`);
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
}

function stepSummary(col: CollectResult | undefined, colErr: unknown, sc: ScoringSummary | undefined, scErr: unknown): string {
  const out: string[] = [`## JobHunter run${dryRun ? ' (dry run)' : ''}`, ''];

  out.push('### Collect', '');
  if (col) {
    out.push('| Source | Fetched | New | Passed | Error |', '|---|---:|---:|---:|---|');
    for (const r of col.reports) out.push(`| ${r.source}${r.alert ? ' :warning:' : ''} | ${r.fetched} | ${r.newAfterDedupe} | ${r.passedFilter} | ${md(r.error.slice(0, 80))} |`);
    const alerts = col.reports.filter((r) => r.alert);
    if (alerts.length) out.push('', `**Alerts** (0 postings ${alerts[0]!.zeroStreak}+ runs in a row): ${alerts.map((r) => r.source).join(', ')}`);
  } else {
    out.push(`**Collect crashed:** ${md(errLine(colErr))}`);
  }

  out.push('', '### Scoring', '');
  if (sc) {
    out.push(`Scored **${sc.scored}** / ${sc.considered} (pending ${sc.pending}, failed ${sc.failed}, skipped ${sc.skipped})`, '');
    out.push(`| ${SCORE_BANDS.join(' | ')} |`, `|${SCORE_BANDS.map(() => '---:').join('|')}|`, `| ${SCORE_BANDS.map((b) => sc.byBand[b]).join(' | ')} |`);
    if (sc.results.length) {
      out.push('', '| Score | Title | Company |', '|---:|---|---|');
      for (const r of sc.results.slice(0, 10)) out.push(`| ${r.score} | [${md(r.title)}](${r.url}) | ${md(r.company)} |`);
    }
    if (sc.warnings.length) out.push('', `${sc.warnings.length} warning(s), see the job log.`);
  } else {
    out.push(`**Scoring crashed:** ${md(errLine(scErr))}`);
  }
  return `${out.join('\n')}\n`;
}

async function main(): Promise<number> {
  const api = getSheetsClient();
  const sheetId = getSheetId();

  let col: CollectResult | undefined;
  let colErr: unknown;
  try {
    col = await collect(api, sheetId, { dryRun });
    printCollect(col);
  } catch (err) {
    colErr = err;
    console.error(`ERROR in collect: ${errText(err)}`);
  }

  let sc: ScoringSummary | undefined;
  let scErr: unknown;
  try {
    sc = await runScoring(api, sheetId, { dryRun, limit: Number.isFinite(limit) ? limit : undefined });
    printScoring(sc);
  } catch (err) {
    scErr = err;
    console.error(`ERROR in scoring: ${errText(err)}`);
  }

  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    try {
      appendFileSync(summaryFile, stepSummary(col, colErr, sc, scErr));
    } catch (err) {
      console.warn(`WARNING: could not write the step summary: ${errLine(err)}`);
    }
  }
  if (dryRun) console.log('\nDry run: nothing written.');
  return col && sc ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`ERROR: ${errText(err)}`);
    process.exit(1);
  },
);
