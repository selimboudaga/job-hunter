/**
 * In-memory SheetApi for tests: a grid per tab (row 0 = header from schema.ts), A1 ranges like the Sheets API
 * ('tab'!1:1, 'tab'!C2:C, 'tab'!D5, 'tab'!D5:F5), trailing empty cells dropped like Google does.
 */
import { TABS, type TabName } from '../../../src/sheet/schema';
import type { SheetApi } from './sheetCore';

type Cell = string | number | boolean;

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export class FakeSheet implements SheetApi {
  readonly grids = new Map<string, string[][]>();
  readonly writes: Array<{ range: string; values: Cell[][] }> = [];
  getCalls = 0;

  constructor(data: Partial<Record<TabName, Array<Record<string, string | number | boolean>>>> = {}) {
    for (const def of TABS) {
      const header = def.columns.map((c) => c.name);
      const rows = (data[def.name] ?? []).map((r) => header.map((h) => (r[h] === undefined ? '' : String(r[h]))));
      this.grids.set(def.name, [header, ...rows]);
    }
  }

  private parse(range: string) {
    const m = /^'([^']+)'!([A-Z]*)(\d*)(?::([A-Z]*)(\d*))?$/.exec(range);
    if (!m) throw new Error(`bad range ${range}`);
    const grid = this.grids.get(m[1]!);
    if (!grid) throw new Error(`no tab ${m[1]}`);
    const width = Math.max(...grid.map((r) => r.length));
    const c1 = m[2] ? colIndex(m[2]) : 0;
    const r1 = m[3] ? Number(m[3]) - 1 : 0;
    const hasEnd = m[4] !== undefined || m[5] !== undefined;
    const c2 = hasEnd ? (m[4] ? colIndex(m[4]) : width - 1) : c1;
    const r2 = hasEnd ? (m[5] ? Number(m[5]) - 1 : grid.length - 1) : r1;
    return { grid, c1, r1, c2, r2 };
  }

  async batchGet(ranges: string[], dim: 'ROWS' | 'COLUMNS'): Promise<string[][][]> {
    this.getCalls++;
    return ranges.map((range) => {
      const { grid, c1, r1, c2, r2 } = this.parse(range);
      const rows: string[][] = [];
      for (let r = r1; r <= r2 && r < grid.length; r++) rows.push(Array.from({ length: c2 - c1 + 1 }, (_, i) => grid[r]?.[c1 + i] ?? ''));
      const out = dim === 'ROWS' ? rows : Array.from({ length: c2 - c1 + 1 }, (_, i) => rows.map((row) => row[i]!));
      const trimmed = out.map((line) => {
        const l = [...line];
        while (l.length && l[l.length - 1] === '') l.pop();
        return l;
      });
      while (trimmed.length && trimmed[trimmed.length - 1]!.length === 0) trimmed.pop();
      return trimmed;
    });
  }

  async batchUpdate(data: Array<{ range: string; values: Cell[][] }>): Promise<void> {
    for (const d of data) {
      this.writes.push(d);
      const { grid, c1, r1 } = this.parse(d.range);
      d.values.forEach((row, ri) => {
        while (grid.length <= r1 + ri) grid.push([]);
        row.forEach((v, ci) => (grid[r1 + ri]![c1 + ci] = String(v)));
      });
    }
  }

  /** Row object by key (column A) for assertions. */
  row(tab: TabName, key: string): Record<string, string> | undefined {
    const grid = this.grids.get(tab)!;
    const header = grid[0]!;
    const r = grid.find((row, i) => i > 0 && row[0] === key);
    return r ? Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])) : undefined;
  }

  /** Simulates another writer (pipeline / Apps Script) changing a cell. */
  set(tab: TabName, key: string, column: string, value: string): void {
    const grid = this.grids.get(tab)!;
    const r = grid.find((row, i) => i > 0 && row[0] === key)!;
    r[grid[0]!.indexOf(column)] = value;
  }
}
