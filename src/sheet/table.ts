import type { sheets_v4 } from '@googleapis/sheets';
import { CELL_MAX, truncate } from '../lib/text.js';
import type { TabDef } from './schema.js';

export type CellValue = string | number | boolean | null | undefined;
export type RowObject = Record<string, CellValue>;

const APPEND_CHUNK = 500;
const UPDATE_CHUNK = 500; // ranges per values.batchUpdate call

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

/**
 * Access to one tab by column NAME (never by position or row number).
 * Enforces the writer rules: RAW writes, enum values checked here (the API ignores the Sheet's dropdown rules),
 * text truncated to the cell limit, unknown columns rejected.
 */
export class SheetTable {
  private headerCache?: string[];

  constructor(
    private readonly api: sheets_v4.Sheets,
    private readonly spreadsheetId: string,
    readonly def: TabDef,
  ) {}

  private get ref(): string {
    return `'${this.def.name}'`;
  }

  async header(): Promise<string[]> {
    if (!this.headerCache) {
      const res = await this.api.spreadsheets.values.get({ spreadsheetId: this.spreadsheetId, range: `${this.ref}!1:1` });
      this.headerCache = (res.data.values?.[0] ?? []).map((v) => String(v).trim());
      const missing = this.def.columns.map((c) => c.name).filter((n) => !this.headerCache!.includes(n));
      if (missing.length) throw new Error(`Tab "${this.def.name}" is missing columns ${missing.join(', ')}. Run npm run setup:sheet.`);
    }
    return this.headerCache;
  }

  /**
   * Reads only the given columns for all data rows (cheap: one range per column).
   * Rows whose key cell (column A: id / key) is empty are ignored: empty grid rows still hold unchecked
   * checkboxes (FALSE), which must not be mistaken for data.
   */
  async readColumns<K extends string>(names: readonly K[]): Promise<Array<Record<K, string>>> {
    const header = await this.header();
    const ranges = [header[0]!, ...names].map((n) => {
      const i = header.indexOf(n);
      if (i < 0) throw new Error(`Unknown column ${this.def.name}.${n}`);
      return `${this.ref}!${colLetter(i)}2:${colLetter(i)}`;
    });
    const res = await this.api.spreadsheets.values.batchGet({ spreadsheetId: this.spreadsheetId, ranges, majorDimension: 'COLUMNS' });
    const [keys = [], ...cols] = (res.data.valueRanges ?? []).map((vr) => (vr.values?.[0] ?? []).map((v) => String(v ?? '')));
    const out: Array<Record<K, string>> = [];
    keys.forEach((key, r) => {
      if (key.trim()) out.push(Object.fromEntries(names.map((n, ci) => [n, cols[ci]?.[r] ?? ''])) as Record<K, string>);
    });
    return out;
  }

  /**
   * Deletes the rows with these ids (looked up by id at call time, so sorting the Sheet is harmless).
   * One atomic batch, bottom-up so indexes stay valid. Returns the number of rows deleted.
   */
  async deleteByIds(ids: ReadonlySet<string>): Promise<number> {
    if (ids.size === 0) return 0;
    const header = await this.header();
    const keyName = header[0]!;
    const [col, meta] = await Promise.all([
      this.api.spreadsheets.values.get({ spreadsheetId: this.spreadsheetId, range: `${this.ref}!A:A` }),
      this.api.spreadsheets.get({ spreadsheetId: this.spreadsheetId, fields: 'sheets(properties(sheetId,title))' }),
    ]);
    if (keyName !== 'id') throw new Error(`${this.def.name}: rows can only be deleted by id`);
    const sheetId = meta.data.sheets?.find((s) => s.properties?.title === this.def.name)?.properties?.sheetId;
    if (sheetId === undefined || sheetId === null) throw new Error(`Tab ${this.def.name} not found`);
    const rowIndexes = (col.data.values ?? [])
      .map((r, i) => ({ id: String(r[0] ?? ''), i }))
      .filter((r) => r.i > 0 && ids.has(r.id))
      .map((r) => r.i)
      .sort((a, b) => b - a);
    // merge contiguous rows into ranges (fewer requests)
    const ranges: Array<[number, number]> = [];
    for (const i of rowIndexes) {
      const last = ranges[ranges.length - 1];
      if (last && last[0] === i + 1) last[0] = i;
      else ranges.push([i, i + 1]);
    }
    if (ranges.length) {
      await this.api.spreadsheets.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: {
          requests: ranges.map(([start, end]) => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: start, endIndex: end } } })),
        },
      });
    }
    return rowIndexes.length;
  }

  private toCell(column: string, value: CellValue): string | number | boolean {
    if (value === null || value === undefined) return '';
    const def = this.def.columns.find((c) => c.name === column);
    if (def?.type === 'enum' && value !== '' && !def.options?.includes(String(value))) {
      throw new Error(`Invalid value "${String(value)}" for ${this.def.name}.${column} (allowed: ${def.options?.join(', ')})`);
    }
    if (def?.type === 'bool') return Boolean(value);
    if ((def?.type === 'number' || def?.type === 'score') && value !== '') {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`Invalid number "${String(value)}" for ${this.def.name}.${column}`);
      return n;
    }
    return typeof value === 'string' ? truncate(value, CELL_MAX) : value;
  }

  /**
   * Updates only the given cells of the rows with these ids. Rows are found by id at call time (column A is read
   * once), so sorting or inserting rows in the Sheet meanwhile is harmless. Each row's cells are grouped into
   * contiguous column runs (one range each) and written RAW in chunks of UPDATE_CHUNK ranges.
   * Unknown columns throw (nothing written); ids not in the tab are returned in `missing`.
   */
  async updateById(updates: ReadonlyMap<string, RowObject>): Promise<{ updated: number; missing: string[] }> {
    if (updates.size === 0) return { updated: 0, missing: [] };
    const header = await this.header();
    const keyName = header[0]!;
    if (keyName !== 'id') throw new Error(`${this.def.name}: rows can only be updated by id`);

    // validate and convert everything before touching the Sheet
    const prepared = new Map<string, Array<{ col: number; value: string | number | boolean }>>();
    for (const [id, row] of updates) {
      const cells: Array<{ col: number; value: string | number | boolean }> = [];
      for (const [key, value] of Object.entries(row)) {
        const col = header.indexOf(key);
        if (col < 0) throw new Error(`Unknown column ${this.def.name}.${key}`);
        if (key === keyName) {
          if (String(value ?? '') !== id) throw new Error(`${this.def.name}: the id of row ${id} cannot be changed`);
          continue;
        }
        cells.push({ col, value: this.toCell(key, value) });
      }
      prepared.set(id, cells.sort((a, b) => a.col - b.col));
    }

    const res = await this.api.spreadsheets.values.get({ spreadsheetId: this.spreadsheetId, range: `${this.ref}!A:A` });
    const rowOf = new Map<string, number>(); // id -> 1-based Sheet row
    (res.data.values ?? []).forEach((r, i) => {
      const id = String(r?.[0] ?? '').trim();
      if (i > 0 && id && !rowOf.has(id)) rowOf.set(id, i + 1);
    });

    const data: sheets_v4.Schema$ValueRange[] = [];
    const missing: string[] = [];
    let updated = 0;
    for (const [id, cells] of prepared) {
      const rowNum = rowOf.get(id);
      if (rowNum === undefined) {
        missing.push(id);
        continue;
      }
      updated++;
      for (let i = 0; i < cells.length; ) {
        let j = i;
        while (j + 1 < cells.length && cells[j + 1]!.col === cells[j]!.col + 1) j++;
        data.push({
          range: `${this.ref}!${colLetter(cells[i]!.col)}${rowNum}:${colLetter(cells[j]!.col)}${rowNum}`,
          values: [cells.slice(i, j + 1).map((c) => c.value)],
        });
        i = j + 1;
      }
    }
    for (let i = 0; i < data.length; i += UPDATE_CHUNK) {
      await this.api.spreadsheets.values.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: { valueInputOption: 'RAW', data: data.slice(i, i + UPDATE_CHUNK) },
      });
    }
    return { updated, missing };
  }

  /**
   * Appends rows in as few API calls as possible. Each row is an object keyed by column name and must have the
   * key column (column A: id / key) filled. The end of the data is found from column A only: unchecked
   * checkboxes on empty rows would otherwise count as data and push new rows down.
   */
  async append(rows: readonly RowObject[]): Promise<void> {
    if (rows.length === 0) return;
    const header = await this.header();
    const values = rows.map((row) => {
      for (const key of Object.keys(row)) {
        if (!header.includes(key)) throw new Error(`Unknown column ${this.def.name}.${key}`);
      }
      if (!String(row[header[0]!] ?? '').trim()) throw new Error(`${this.def.name}: every row needs ${header[0]}`);
      return header.map((h) => this.toCell(h, row[h]));
    });
    for (let i = 0; i < values.length; i += APPEND_CHUNK) {
      await this.api.spreadsheets.values.append({
        spreadsheetId: this.spreadsheetId,
        range: `${this.ref}!A:A`,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: { values: values.slice(i, i + APPEND_CHUNK) },
      });
    }
  }
}
