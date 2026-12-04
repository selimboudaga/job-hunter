/**
 * Full scheduled run (GitHub Actions): collect -> AI scoring -> apply kits / queued emails.
 *   npm run pipeline                         -> collect + score + apply, write to the Sheet
 *   npm run pipeline -- --dry-run --limit=5  -> same, write/upload nothing (the AI is still called, PDFs rendered)
 * A crash in one stage still lets the next ones run on what the Sheet already has; the run then exits 1.
 * If GITHUB_STEP_SUMMARY is set, a short Markdown report is appended to it.
 */
import { appendFileSync } from 'node:fs';
import { lazyPdfRenderer, runApply, type ApplySummary } from '../src/pipeline/apply.js';
import { collect, type CollectResult } from '../src/pipeline/collect.js';
import { runScoring, SCORE_BANDS, type ScoringSummary } from '../src/pipeline/score.js';
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';
import { runSpontaneous, type SpontaneousSummary } from '../src/spontaneous/run.js';
import { printSpontaneous } from './spontaneous.js';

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

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function printApply(res: ApplySummary): void {
  console.log(
    `\n== apply ${dryRun ? '[DRY RUN] ' : ''}eligible ${res.eligible}, considered ${res.considered}, kits ${res.kits}, queued emails ${res.queued}, PDFs ${res.pdfs}, skipped ${res.skipped}`,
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
  }
  for (const w of res.warnings) console.warn(`WARNING: ${w}`);
}

function applySummaryMd(ap: ApplySummary | undefined, apErr: unknown): string[] {
  const out: string[] = ['', '### Apply', ''];
  if (!ap) {
    out.push(`**Apply crashed:** ${md(errLine(apErr))}`);
    return out;
  }
  out.push(`Kits **${ap.kits}** / ${ap.considered} (eligible ${ap.eligible}, skipped ${ap.skipped}), queued emails **${ap.queued}**, PDFs ${ap.pdfs}`);
  const queued = ap.results.filter((r) => r.channel === 'email');
  if (queued.length) {
    out.push('', '**Queued emails**', '', '| Score | Title | Company | To | Send after |', '|---:|---|---|---|---|');
    for (const r of queued) out.push(`| ${r.score} | [${md(r.title)}](${r.url}) | ${md(r.company)} | ${md(r.toEmail ?? '')} | ${r.sendAfter ?? ''} |`);
  }
  const kits = ap.results.filter((r) => r.channel === 'manual');
  if (kits.length) {
    out.push('', '**Kits ready (apply by hand)**', '', '| Score | Title | Company | PDF |', '|---:|---|---|---|');
    for (const r of kits.slice(0, 25)) out.push(`| ${r.score} | [${md(r.title)}](${r.url}) | ${md(r.company)} | ${r.pdfUrl ? `[PDF](${r.pdfUrl})` : r.pdf ? 'yes' : ''} |`);
    if (kits.length > 25) out.push('', `…and ${kits.length - 25} more in the Sheet.`);
  }
  if (ap.warnings.length) out.push('', `${ap.warnings.length} warning(s), see the job log.`);
  return out;
}

function stepSummary(
  col: CollectResult | undefined,
  colErr: unknown,
  sc: ScoringSummary | undefined,
  scErr: unknown,
  ap: ApplySummary | undefined,
  apErr: unknown,
): string {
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
  out.push(...applySummaryMd(ap, apErr));
  return `${out.join('\n')}\n`;
}

function spontaneousSummaryMd(sp: SpontaneousSummary | undefined, spErr: unknown): string {
  const out: string[] = ['', '### Spontaneous applications', ''];
  if (!sp) out.push(`**Spontaneous drafting crashed:** ${md(errLine(spErr))}`);
  else {
    out.push(`Drafted **${sp.drafted.length}**, waiting for approval ${sp.waiting + (dryRun ? 0 : sp.drafted.length)}, companies available ${sp.available}`);
    if (sp.drafted.length) {
      out.push('', '| Company | City | To |', '|---|---|---|');
      for (const d of sp.drafted) out.push(`| ${md(d.company)} | ${md(d.city)} | ${md(d.toEmail)} |`);
    }
    if (sp.warnings.length) out.push('', `${sp.warnings.length} warning(s), see the job log.`);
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

  let ap: ApplySummary | undefined;
  let apErr: unknown;
  const pdf = lazyPdfRenderer(async () => (await import('../src/letters/pdf.js')).createPdfRenderer());
  try {
    ap = await runApply(api, sheetId, { dryRun, limit: Number.isFinite(limit) ? limit : undefined }, { pdf });
    printApply(ap);
  } catch (err) {
    apErr = err;
    console.error(`ERROR in apply: ${errText(err)}`);
  } finally {
    await pdf.close().catch((err: unknown) => console.warn(`WARNING: could not close the PDF renderer: ${errLine(err)}`));
  }

  // spontaneous applications: drafts waiting for Selim's approval (nothing is sent here)
  let sp: SpontaneousSummary | undefined;
  let spErr: unknown;
  try {
    sp = await runSpontaneous(api, sheetId, { dryRun });
    console.log(`\n== spontaneous ${dryRun ? '[DRY RUN] ' : ''}`);
    printSpontaneous(sp, dryRun);
  } catch (err) {
    spErr = err;
    console.error(`ERROR in spontaneous: ${errText(err)}`);
  }

  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    try {
      appendFileSync(summaryFile, stepSummary(col, colErr, sc, scErr, ap, apErr) + spontaneousSummaryMd(sp, spErr));
    } catch (err) {
      console.warn(`WARNING: could not write the step summary: ${errLine(err)}`);
    }
  }
  if (dryRun) console.log('\nDry run: nothing written.');
  return col && sc && ap && sp ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`ERROR: ${errText(err)}`);
    process.exit(1);
  },
);
