/**
 * Creates / updates the JobHunter Google Sheet from src/sheet/schema.ts.
 *
 *   npm run setup:sheet:dry   -> print the plan, write nothing
 *   npm run setup:sheet       -> apply
 *
 * Idempotent: safe to re-run. It
 *  - creates missing tabs,
 *  - appends missing columns at the end (never reorders, renames or deletes; unknown columns are left alone),
 *  - (re)applies header style, hover notes, dropdowns / checkboxes, column widths, filters and header protection,
 *  - seeds config keys that are missing (existing values are never overwritten),
 *  - deletes tabs that are not in the schema only if they are completely empty (e.g. the default "Sheet1").
 *
 * Needs .env: GOOGLE_SERVICE_ACCOUNT_JSON (key file path or raw JSON) and SHEET_ID.
 * The Sheet must be shared with the service-account email as Editor.
 */
import type { sheets_v4 } from '@googleapis/sheets';
import { getServiceAccountEmail, getSheetId, getSheetsClient } from '../src/sheet/client.js';
import { CONFIG, CONFIG_DEFAULTS, TABS, type Column, type TabDef } from '../src/sheet/schema.js';

type Request = sheets_v4.Schema$Request;
type Spreadsheet = sheets_v4.Schema$Spreadsheet;
type SheetProps = sheets_v4.Schema$SheetProperties;

const DRY = process.argv.includes('--dry-run');
const HEADER_BG = { red: 0.85, green: 0.91, blue: 0.97 };
const PROTECT_PREFIX = 'jobhunter:header:';
const SHEET_TIMEZONE = 'Africa/Tunis';
const FILTERED_TABS = new Set(['jobs', 'applications', 'contacts', 'source_health']);

const plan: string[] = [];
const note = (s: string) => plan.push(s);

/** A1 sheet reference: 'tab name' */
const ref = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

/** 0-based column index -> A1 letters */
function colLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function validationRule(c: Column): sheets_v4.Schema$DataValidationRule | undefined {
  switch (c.type) {
    case 'enum':
      return {
        condition: { type: 'ONE_OF_LIST', values: (c.options ?? []).map((v) => ({ userEnteredValue: v })) },
        strict: true,
        showCustomUi: true,
      };
    case 'bool':
      return { condition: { type: 'BOOLEAN' }, strict: true };
    case 'score':
      return {
        condition: { type: 'NUMBER_BETWEEN', values: [{ userEnteredValue: '0' }, { userEnteredValue: '100' }] },
        strict: true,
        inputMessage: 'Score from 0 to 100',
      };
    case 'number':
      return { condition: { type: 'NUMBER_GREATER_THAN_EQ', values: [{ userEnteredValue: '0' }] }, strict: true };
    default:
      return undefined;
  }
}

async function getMeta(api: sheets_v4.Sheets, spreadsheetId: string): Promise<Spreadsheet> {
  const res = await api.spreadsheets.get({
    spreadsheetId,
    fields:
      'properties(title,locale,timeZone),sheets(properties(sheetId,title,gridProperties(rowCount,columnCount,frozenRowCount)),protectedRanges(protectedRangeId,description))',
  });
  return res.data;
}

function findSheet(meta: Spreadsheet, title: string): sheets_v4.Schema$Sheet | undefined {
  return meta.sheets?.find((s) => s.properties?.title === title);
}

async function readHeaders(api: sheets_v4.Sheets, spreadsheetId: string, tabs: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (tabs.length === 0) return out;
  const res = await api.spreadsheets.values.batchGet({ spreadsheetId, ranges: tabs.map((t) => `${ref(t)}!1:1`) });
  res.data.valueRanges?.forEach((vr, i) => {
    const row = (vr.values?.[0] ?? []).map((v) => String(v ?? '').trim());
    while (row.length && row[row.length - 1] === '') row.pop();
    out.set(tabs[i]!, row);
  });
  return out;
}

interface HeaderPlan {
  final: string[]; // header row after setup
  added: string[]; // schema columns appended
}

function planHeaders(tab: TabDef, current: string[]): HeaderPlan {
  const defined = tab.columns.map((c) => c.name);
  if (current.length === 0) return { final: defined, added: defined };
  const dupes = current.filter((h, i) => h && current.indexOf(h) !== i);
  if (dupes.length) throw new Error(`Tab "${tab.name}" has duplicate headers: ${[...new Set(dupes)].join(', ')}. Fix them first.`);
  const added = defined.filter((name) => !current.includes(name));
  const unknown = current.filter((h) => h && !defined.includes(h));
  if (unknown.length) note(`${tab.name}: leaving extra columns untouched: ${unknown.join(', ')}`);
  return { final: [...current, ...added], added };
}

function formatRequests(tab: TabDef, props: SheetProps, header: string[], meta: Spreadsheet): Request[] {
  const sheetId = props.sheetId!;
  const reqs: Request[] = [];

  reqs.push({
    updateSheetProperties: {
      properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
      fields: 'gridProperties.frozenRowCount',
    },
  });
  reqs.push({
    repeatCell: {
      range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: header.length },
      cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: HEADER_BG, verticalAlignment: 'MIDDLE' } },
      fields: 'userEnteredFormat(textFormat.bold,backgroundColor,verticalAlignment)',
    },
  });

  for (const col of tab.columns) {
    const i = header.indexOf(col.name);
    if (i < 0) continue;
    const colRange = { sheetId, startColumnIndex: i, endColumnIndex: i + 1 };

    // hover note on the header cell
    reqs.push({
      updateCells: {
        range: { ...colRange, startRowIndex: 0, endRowIndex: 1 },
        rows: [{ values: [{ note: col.note }] }],
        fields: 'note',
      },
    });
    // dropdown / checkbox / number rule (or clear a stale one) on all data rows
    const rule = validationRule(col);
    reqs.push({ setDataValidation: { range: { ...colRange, startRowIndex: 1 }, ...(rule ? { rule } : {}) } });
    // text-like columns stay plain text: a date or number typed by hand is not converted
    if (!['number', 'score', 'bool'].includes(col.type)) {
      reqs.push({
        repeatCell: {
          range: { ...colRange, startRowIndex: 1 },
          cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
          fields: 'userEnteredFormat.numberFormat',
        },
      });
    }
    // long text stays on one line (no giant rows)
    if (col.type === 'longtext') {
      reqs.push({
        repeatCell: {
          range: { ...colRange, startRowIndex: 1 },
          cell: { userEnteredFormat: { wrapStrategy: 'CLIP' } },
          fields: 'userEnteredFormat.wrapStrategy',
        },
      });
    }
    if (col.width) {
      reqs.push({
        updateDimensionProperties: {
          range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
          properties: { pixelSize: col.width },
          fields: 'pixelSize',
        },
      });
    }
  }

  if (FILTERED_TABS.has(tab.name)) {
    reqs.push({ setBasicFilter: { filter: { range: { sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: header.length } } } });
  }

  // warning (not a lock) when someone edits the header row
  const description = PROTECT_PREFIX + tab.name;
  const sheet = findSheet(meta, tab.name);
  if (!sheet?.protectedRanges?.some((p) => p.description === description)) {
    reqs.push({
      addProtectedRange: {
        protectedRange: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, description, warningOnly: true },
      },
    });
  }
  return reqs;
}

/** Formula argument separator for the Sheet's locale: ';' where the decimal mark is a comma (e.g. fr_FR), else ','. */
function formulaSeparator(locale: string | null | undefined): string {
  try {
    return new Intl.NumberFormat((locale ?? 'en_US').replace('_', '-')).format(1.5).includes(',') ? ';' : ',';
  } catch {
    return ',';
  }
}

/** Per-row rule on config `value` cells, based on the row's `type` (values are stored as text). */
function configValueRule(type: string, cellA1: string, sep: string): sheets_v4.Schema$DataValidationRule | undefined {
  const regex = (pattern: string, help: string): sheets_v4.Schema$DataValidationRule => ({
    condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: `=REGEXMATCH(TO_TEXT(${cellA1})${sep}"${pattern}")` }] },
    strict: true,
    inputMessage: help,
  });
  switch (type) {
    case 'number':
      return regex('^[0-9]+$', 'Whole number, e.g. 70');
    case 'boolean':
      return {
        condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'TRUE' }, { userEnteredValue: 'FALSE' }] },
        strict: true,
        showCustomUi: true,
      };
    case 'time':
      return regex('^([01][0-9]|2[0-3]):[0-5][0-9]$', 'Time HH:MM, e.g. 09:00');
    case 'date':
      return regex('^$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$', 'Date YYYY-MM-DD, or empty');
    default:
      return undefined; // string / list: free text
  }
}

function explainApiError(err: unknown, saEmail: string): never {
  const e = err as { code?: number; status?: number; message?: string };
  const code = e.code ?? e.status;
  const msg = e.message ?? String(err);
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) {
    throw new Error('Google Sheets API is not enabled in the Cloud project: APIs & Services -> Library -> Google Sheets API -> Enable.');
  }
  if (code === 403) throw new Error(`No access to the Sheet. Share it with ${saEmail} as Editor.`);
  if (code === 404) throw new Error('Spreadsheet not found: check SHEET_ID in .env (the part between /d/ and /edit in the URL).');
  throw err;
}

async function main(): Promise<void> {
  const spreadsheetId = getSheetId();
  const saEmail = getServiceAccountEmail();
  const api = getSheetsClient();
  console.log(`${DRY ? '[DRY RUN] ' : ''}Service account: ${saEmail}`);

  let meta: Spreadsheet;
  try {
    meta = await getMeta(api, spreadsheetId);
  } catch (err) {
    explainApiError(err, saEmail);
  }
  console.log(`Spreadsheet: "${meta.properties?.title}"`);
  console.log(`Existing tabs: ${(meta.sheets ?? []).map((s) => `"${s.properties?.title}"`).join(', ') || '(none)'}\n`);

  // ---- 0. spreadsheet time zone = Tunis (Europe/Paris would drift by 1 h in summer)
  if (meta.properties?.timeZone !== SHEET_TIMEZONE) {
    note(`spreadsheet time zone: ${meta.properties?.timeZone} -> ${SHEET_TIMEZONE}`);
    if (!DRY) {
      await api.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: [{ updateSpreadsheetProperties: { properties: { timeZone: SHEET_TIMEZONE }, fields: 'timeZone' } }] },
      });
    }
  }

  // ---- 1. structure: missing tabs, missing grid columns
  const existingTabs = TABS.filter((t) => findSheet(meta, t.name)).map((t) => t.name);
  const currentHeaders = await readHeaders(api, spreadsheetId, existingTabs);
  const headerPlans = new Map<string, HeaderPlan>();
  const structural: Request[] = [];

  for (const tab of TABS) {
    const sheet = findSheet(meta, tab.name);
    const hp = planHeaders(tab, currentHeaders.get(tab.name) ?? []);
    headerPlans.set(tab.name, hp);
    if (!sheet) {
      note(`${tab.name}: create tab with ${tab.columns.length} columns`);
      structural.push({
        addSheet: {
          properties: { title: tab.name, gridProperties: { rowCount: 1000, columnCount: hp.final.length, frozenRowCount: 1 } },
        },
      });
      continue;
    }
    if (hp.added.length) note(`${tab.name}: add columns ${hp.added.join(', ')}`);
    const cols = sheet.properties?.gridProperties?.columnCount ?? 0;
    if (cols < hp.final.length) {
      structural.push({ appendDimension: { sheetId: sheet.properties!.sheetId!, dimension: 'COLUMNS', length: hp.final.length - cols } });
    }
  }

  if (!DRY && structural.length) {
    await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: structural } });
    meta = await getMeta(api, spreadsheetId);
  }

  // ---- 2. header rows
  const headerWrites = TABS.filter((t) => (headerPlans.get(t.name)?.added.length ?? 0) > 0).map((t) => {
    const final = headerPlans.get(t.name)!.final;
    return { range: `${ref(t.name)}!A1:${colLetter(final.length - 1)}1`, values: [final] };
  });
  if (!DRY && headerWrites.length) {
    await api.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: 'RAW', data: headerWrites } });
  }

  // ---- 3. formatting, notes, validation, filters, protection
  note('all tabs: header style, hover notes, dropdowns/checkboxes, widths, filters, header protection (re-applied)');
  if (!DRY) {
    const reqs: Request[] = [];
    for (const tab of TABS) {
      const props = findSheet(meta, tab.name)?.properties;
      if (props) reqs.push(...formatRequests(tab, props, headerPlans.get(tab.name)!.final, meta));
    }
    await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: reqs } });
  }

  // ---- 4. config defaults (missing keys only)
  const cfgHeader = headerPlans.get(CONFIG.name)!.final;
  const keyCol = cfgHeader.indexOf('key');
  let existingKeys = new Set<string>();
  if (findSheet(meta, CONFIG.name) && currentHeaders.has(CONFIG.name)) {
    const res = await api.spreadsheets.values.get({ spreadsheetId, range: `${ref(CONFIG.name)}!${colLetter(keyCol)}2:${colLetter(keyCol)}` });
    existingKeys = new Set((res.data.values ?? []).map((r) => String(r[0] ?? '').trim()).filter(Boolean));
  }
  const missing = CONFIG_DEFAULTS.filter((c) => !existingKeys.has(c.key));
  if (missing.length) {
    note(`config: add ${missing.length} setting(s): ${missing.map((c) => c.key).join(', ')}`);
    if (!DRY) {
      const rows = missing.map((entry) =>
        cfgHeader.map((h) => (h in entry ? String(entry[h as keyof typeof entry]) : '')),
      );
      await api.spreadsheets.values.append({
        spreadsheetId,
        range: `${ref(CONFIG.name)}!A1`,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: rows },
      });
    }
  }

  // ---- 4b. per-row checks on config values (number / boolean / time / date)
  note('config: value checks per row (number, TRUE/FALSE, HH:MM, YYYY-MM-DD) (re-applied)');
  if (!DRY) {
    const cfgSheet = findSheet(meta, CONFIG.name)!;
    const res = await api.spreadsheets.values.get({ spreadsheetId, range: ref(CONFIG.name) });
    const rows = res.data.values ?? [];
    const typeCol = cfgHeader.indexOf('type');
    const valueCol = cfgHeader.indexOf('value');
    const reqs: Request[] = rows.slice(1).map((row, i) => {
      const rowIndex = i + 1; // 0-based grid row (row 0 = header)
      const rule = configValueRule(String(row[typeCol] ?? ''), `${colLetter(valueCol)}${rowIndex + 1}`, formulaSeparator(meta.properties?.locale));
      return {
        setDataValidation: {
          range: { sheetId: cfgSheet.properties!.sheetId!, startRowIndex: rowIndex, endRowIndex: rowIndex + 1, startColumnIndex: valueCol, endColumnIndex: valueCol + 1 },
          ...(rule ? { rule } : {}),
        },
      };
    });
    if (reqs.length) await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: reqs } });
  }

  // ---- 5. remove leftover tabs that are not in the schema, only if completely empty
  const schemaTabs = new Set<string>(TABS.map((t) => t.name));
  for (const s of meta.sheets ?? []) {
    const title = s.properties?.title ?? '';
    if (schemaTabs.has(title)) continue;
    const res = await api.spreadsheets.values.get({ spreadsheetId, range: ref(title) });
    if ((res.data.values ?? []).length > 0) {
      note(`keep extra tab "${title}" (it has content)`);
      continue;
    }
    note(`delete empty extra tab "${title}"`);
    if (!DRY) {
      await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ deleteSheet: { sheetId: s.properties!.sheetId! } }] } });
    }
  }

  console.log(plan.map((p) => `- ${p}`).join('\n'));
  console.log(`\n${DRY ? 'Dry run: nothing written.' : 'Done.'} https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`);
}

main().catch((err: unknown) => {
  console.error(`\nERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
