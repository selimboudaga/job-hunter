/**
 * Set one config value in the Sheet (row found by key, never by row number).
 *   npm run config:set -- <key> <value>
 */
import { getSheetId, getSheetsClient } from '../src/sheet/client.js';
import { CONFIG, CONFIG_DEFAULTS } from '../src/sheet/schema.js';

const [key, ...rest] = process.argv.slice(2);
const value = rest.join(' ');

async function main(): Promise<void> {
  if (!key || rest.length === 0) throw new Error('Usage: npm run config:set -- <key> <value>');
  const entry = CONFIG_DEFAULTS.find((c) => c.key === key);
  if (!entry) throw new Error(`Unknown config key "${key}".`);
  // the API ignores the Sheet's validation rules, so check here (same rules as setup-sheet.ts)
  const formats: Partial<Record<string, [RegExp, string]>> = {
    number: [/^[0-9]+$/, 'a whole number'],
    boolean: [/^(TRUE|FALSE)$/, 'TRUE or FALSE'],
    time: [/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'HH:MM'],
    date: [/^$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, 'YYYY-MM-DD or empty'],
  };
  const format = formats[entry.type];
  if (format && !format[0].test(value)) throw new Error(`"${key}" must be ${format[1]} (got "${value}").`);

  const api = getSheetsClient();
  const spreadsheetId = getSheetId();
  const res = await api.spreadsheets.values.get({ spreadsheetId, range: `'${CONFIG.name}'` });
  const rows = res.data.values ?? [];
  const header = (rows[0] ?? []).map(String);
  const keyCol = header.indexOf('key');
  const valueCol = header.indexOf('value');
  if (keyCol < 0 || valueCol < 0) throw new Error('config tab has no key/value header. Run npm run setup:sheet first.');

  const rowIndex = rows.findIndex((r, i) => i > 0 && String(r[keyCol] ?? '').trim() === key);
  if (rowIndex < 0) throw new Error(`Key "${key}" not found in the config tab. Run npm run setup:sheet first.`);

  const col = String.fromCharCode(65 + valueCol); // config has < 26 columns
  await api.spreadsheets.values.update({
    spreadsheetId,
    range: `'${CONFIG.name}'!${col}${rowIndex + 1}`,
    valueInputOption: 'RAW',
    requestBody: { values: [[value]] },
  });
  console.log(`config.${key} = ${value}`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
