import type { sheets_v4 } from '@googleapis/sheets';
import { CONFIG, CONFIG_DEFAULTS, type ConfigEntry } from './schema.js';
import { SheetTable } from './table.js';

export type ConfigKey = (typeof CONFIG_DEFAULTS)[number]['key'];

/**
 * Settings from the config tab. A missing or invalid value falls back to the default in schema.ts
 * and is reported in `warnings` (so a typo in the Sheet never crashes a run).
 */
export class AppConfig {
  readonly warnings: string[] = [];

  constructor(private readonly values: ReadonlyMap<string, string>) {}

  private entry(key: ConfigKey): ConfigEntry {
    const e = CONFIG_DEFAULTS.find((c) => c.key === key);
    if (!e) throw new Error(`Unknown config key ${key}`);
    return e;
  }

  private raw(key: ConfigKey): string {
    return this.values.get(key) ?? this.entry(key).value;
  }

  string(key: ConfigKey): string {
    return this.raw(key).trim();
  }

  list(key: ConfigKey): string[] {
    return this.raw(key)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  number(key: ConfigKey): number {
    const n = Number(this.raw(key));
    if (Number.isFinite(n) && this.raw(key).trim() !== '') return n;
    this.warnings.push(`config ${key}: "${this.raw(key)}" is not a number, using default ${this.entry(key).value}`);
    return Number(this.entry(key).value);
  }

  bool(key: ConfigKey): boolean {
    const v = this.raw(key).trim().toUpperCase();
    if (v === 'TRUE' || v === 'FALSE') return v === 'TRUE';
    this.warnings.push(`config ${key}: "${this.raw(key)}" is not TRUE/FALSE, using default ${this.entry(key).value}`);
    return this.entry(key).value.toUpperCase() === 'TRUE';
  }
}

export async function loadConfig(api: sheets_v4.Sheets, spreadsheetId: string): Promise<AppConfig> {
  const rows = await new SheetTable(api, spreadsheetId, CONFIG).readColumns(['key', 'value'] as const);
  const values = new Map(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
  const cfg = new AppConfig(values);
  for (const d of CONFIG_DEFAULTS) {
    if (!values.has(d.key)) cfg.warnings.push(`config ${d.key} missing in the Sheet, using default (run npm run setup:sheet)`);
  }
  return cfg;
}
