import 'server-only';
import { readFileSync } from 'node:fs';
import { auth, sheets, type sheets_v4 } from '@googleapis/sheets';
import { SheetStore, type SheetApi } from './sheetCore';
import { HttpError } from './http';

/**
 * Google Sheets client (server only). Env:
 *   GOOGLE_SERVICE_ACCOUNT_JSON = the raw key JSON (Vercel) or a path to the key file (local dev)
 *   SHEET_ID                    = spreadsheet id
 * Only the authenticated client is kept between requests, never Sheet data.
 */
let client: { key: string; api: sheets_v4.Sheets } | undefined;

function misconfigured(name: string): HttpError {
  return new HttpError(500, `Server is not configured: ${name} is missing or invalid.`);
}

function googleClient(): sheets_v4.Sheets {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) throw misconfigured('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (client?.key === raw) return client.api;
  let parsed: { client_email?: string; private_key?: string };
  try {
    parsed = JSON.parse(raw.startsWith('{') ? raw : readFileSync(raw, 'utf8'));
  } catch {
    throw misconfigured('GOOGLE_SERVICE_ACCOUNT_JSON');
  }
  if (!parsed.client_email || !parsed.private_key) throw misconfigured('GOOGLE_SERVICE_ACCOUNT_JSON');
  const jwt = new auth.JWT({
    email: parsed.client_email,
    key: parsed.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  client = { key: raw, api: sheets({ version: 'v4', auth: jwt }) };
  return client.api;
}

function sheetId(): string {
  const id = process.env.SHEET_ID?.trim();
  if (!id) throw misconfigured('SHEET_ID');
  return id;
}

/** Wraps Google errors so no request details / credentials end up in an API response. */
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.error('Google Sheets API error:', err instanceof Error ? err.message : err);
    const code = (err as { code?: unknown; status?: unknown })?.status ?? (err as { code?: unknown })?.code;
    if (code === 429) throw new HttpError(503, 'Google Sheets rate limit reached, try again in a minute.');
    throw new HttpError(502, 'Google Sheets request failed.');
  }
}

export function googleSheetApi(): SheetApi {
  const api = googleClient();
  const spreadsheetId = sheetId();
  return {
    batchGet: (ranges, majorDimension) =>
      call(async () => {
        const res = await api.spreadsheets.values.batchGet({ spreadsheetId, ranges, majorDimension });
        return (res.data.valueRanges ?? []).map((vr) => (vr.values ?? []).map((row) => row.map((v) => String(v ?? ''))));
      }),
    batchUpdate: (data) =>
      call(async () => {
        await api.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: 'RAW', data } });
      }),
  };
}

export function getStore(): SheetStore {
  return new SheetStore(googleSheetApi());
}
