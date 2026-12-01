/**
 * Sheet access by column NAME and row id (never by position / row number), same rules as src/sheet/table.ts:
 * RAW writes, enum values validated against schema.ts, text truncated to the cell limit, only the given cells written,
 * rows whose key cell (column A) is empty are ignored.
 *
 * Pure logic over a tiny SheetApi interface so it can be tested against an in-memory fake (no Google client here).
 */
import { TABS, type TabName } from '../../../src/sheet/schema';

export type CellValue = string | number | boolean | null | undefined;
export type Rec = Record<string, string>;
type Cell = string | number | boolean;

export interface SheetApi {
  /** One entry per range: the 2-D values (strings) in the given major dimension, trailing empties may be missing. */
  batchGet(ranges: string[], majorDimension: 'ROWS' | 'COLUMNS'): Promise<string[][][]>;
  /** values.batchUpdate with valueInputOption RAW. */
  batchUpdate(data: Array<{ range: string; values: Cell[][] }>): Promise<void>;
}

/** A problem with the Sheet itself (missing tab/column, invalid value): the message is safe to show. */
export class SheetError extends Error {}

export const CELL_MAX = 49_000;

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export function colLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const ref = (tab: TabName) => `'${tab}'`;

function tabDef(tab: TabName) {
  const def = TABS.find((t) => t.name === tab);
  if (!def) throw new SheetError(`Unknown tab ${tab}`);
  return def;
}

export interface TabRows {
  tab: TabName;
  header: string[];
  rows: Rec[]; // only the requested columns + the key column, all strings
  rowOf: Map<string, number>; // key (id) -> 1-based Sheet row, as of this read
}

export type ReadSpec = Partial<Record<TabName, readonly string[]>>;
export type ReadResult = Partial<Record<TabName, TabRows>>;

export interface RowUpdate {
  tab: TabName;
  id: string; // value of column A (id, or key for the config tab)
  cells: Record<string, CellValue>;
}

export class SheetStore {
  constructor(private readonly api: SheetApi) {}

  /** Header rows of the given tabs (one API call). */
  async headers(tabs: readonly TabName[]): Promise<Map<TabName, string[]>> {
    const res = await this.api.batchGet(tabs.map((t) => `${ref(t)}!1:1`), 'ROWS');
    const out = new Map<TabName, string[]>();
    tabs.forEach((t, i) => {
      const header = (res[i]?.[0] ?? []).map((v) => String(v ?? '').trim());
      if (!header.length) throw new SheetError(`Tab "${t}" is empty or missing (run npm run setup:sheet).`);
      out.set(t, header);
    });
    return out;
  }

  /**
   * Reads the given columns of several tabs: one call for the headers, one batchGet for all the columns.
   * Fresh on every call (no caching: the pipeline and Apps Script change the Sheet all the time).
   */
  async read(spec: ReadSpec): Promise<ReadResult> {
    const tabs = Object.keys(spec) as TabName[];
    if (!tabs.length) return {};
    const headers = await this.headers(tabs);
    const ranges: string[] = [];
    const plan: Array<{ tab: TabName; key: string; cols: string[]; start: number }> = [];
    for (const tab of tabs) {
      const header = headers.get(tab)!;
      const key = header[0]!;
      const cols = [...new Set(spec[tab]!)].filter((c) => c !== key);
      const missing = cols.filter((c) => !header.includes(c));
      if (missing.length) throw new SheetError(`Tab "${tab}" is missing columns ${missing.join(', ')} (run npm run setup:sheet).`);
      plan.push({ tab, key, cols, start: ranges.length });
      for (const c of [key, ...cols]) {
        const L = colLetter(header.indexOf(c));
        ranges.push(`${ref(tab)}!${L}2:${L}`);
      }
    }
    const res = await this.api.batchGet(ranges, 'COLUMNS');
    const out: ReadResult = {};
    for (const p of plan) {
      const col = (i: number) => (res[p.start + i]?.[0] ?? []).map((v) => String(v ?? ''));
      const keys = col(0);
      const values = p.cols.map((_, i) => col(i + 1));
      const rows: Rec[] = [];
      const rowOf = new Map<string, number>();
      keys.forEach((k, r) => {
        const id = k.trim();
        if (!id) return;
        const rec: Rec = { [p.key]: id };
        p.cols.forEach((c, ci) => (rec[c] = values[ci]![r] ?? ''));
        rows.push(rec);
        if (!rowOf.has(id)) rowOf.set(id, r + 2);
      });
      out[p.tab] = { tab: p.tab, header: headers.get(p.tab)!, rows, rowOf };
    }
    return out;
  }

  /**
   * Reads some (long) cells of ONE row found by a previous read. The key cell is read too and checked: if the row
   * moved meanwhile, returns null (the caller re-reads).
   */
  async readRow(t: TabRows, id: string, cols: readonly string[]): Promise<Rec | null> {
    const rowNum = t.rowOf.get(id);
    if (rowNum === undefined) return null;
    const missing = cols.filter((c) => !t.header.includes(c));
    if (missing.length) throw new SheetError(`Tab "${t.tab}" is missing columns ${missing.join(', ')} (run npm run setup:sheet).`);
    const all = [t.header[0]!, ...cols];
    const res = await this.api.batchGet(
      all.map((c) => `${ref(t.tab)}!${colLetter(t.header.indexOf(c))}${rowNum}`),
      'ROWS',
    );
    const val = (i: number) => String(res[i]?.[0]?.[0] ?? '');
    if (val(0).trim() !== id) return null;
    const rec: Rec = {};
    cols.forEach((c, i) => (rec[c] = val(i + 1)));
    return rec;
  }

  private toCell(tab: TabName, column: string, value: CellValue): Cell {
    if (value === null || value === undefined) return '';
    const def = tabDef(tab).columns.find((c) => c.name === column);
    if (def?.type === 'enum' && value !== '' && !def.options?.includes(String(value))) {
      throw new SheetError(`Invalid value "${String(value)}" for ${tab}.${column}`);
    }
    if (def?.type === 'bool') return Boolean(value);
    if ((def?.type === 'number' || def?.type === 'score') && value !== '') {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new SheetError(`Invalid number "${String(value)}" for ${tab}.${column}`);
      return n;
    }
    return typeof value === 'string' ? truncate(value, CELL_MAX) : value;
  }

  /**
   * Writes ONLY the given cells, in ONE values.batchUpdate (RAW) across tabs. Rows are located with `rowOf` from
   * the read the caller just made (that read is also the optimistic status check). Everything is validated before
   * anything is written. Throws if a row is no longer there.
   */
  async write(read: ReadResult, updates: readonly RowUpdate[]): Promise<void> {
    const data: Array<{ range: string; values: Cell[][] }> = [];
    for (const u of updates) {
      const t = read[u.tab];
      if (!t) throw new Error(`write: tab ${u.tab} was not read`);
      const rowNum = t.rowOf.get(u.id);
      if (rowNum === undefined) throw new SheetError(`Row ${u.id} not found in ${u.tab}`);
      const cells: Array<{ col: number; value: Cell }> = [];
      for (const [name, value] of Object.entries(u.cells)) {
        const col = t.header.indexOf(name);
        if (col < 0) throw new SheetError(`Tab "${u.tab}" is missing column ${name} (run npm run setup:sheet).`);
        if (col === 0) throw new Error(`write: the key column of ${u.tab} cannot be changed`);
        cells.push({ col, value: this.toCell(u.tab, name, value) });
      }
      cells.sort((a, b) => a.col - b.col);
      for (let i = 0; i < cells.length; ) {
        let j = i;
        while (j + 1 < cells.length && cells[j + 1]!.col === cells[j]!.col + 1) j++;
        data.push({
          range: `${ref(u.tab)}!${colLetter(cells[i]!.col)}${rowNum}:${colLetter(cells[j]!.col)}${rowNum}`,
          values: [cells.slice(i, j + 1).map((c) => c.value)],
        });
        i = j + 1;
      }
    }
    if (data.length) await this.api.batchUpdate(data);
  }
}
