import { readFileSync } from 'node:fs';
import { config as loadEnv } from 'dotenv';
import { auth, sheets, type sheets_v4 } from '@googleapis/sheets';

loadEnv({ quiet: true });

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

/** GOOGLE_SERVICE_ACCOUNT_JSON = path to the key file (local) or the raw JSON (GitHub Actions secret). */
function loadServiceAccount(): ServiceAccountKey {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not set (path to the key file, or the raw JSON).');
  const text = raw.startsWith('{') ? raw : readFileSync(raw, 'utf8');
  const key = JSON.parse(text) as Partial<ServiceAccountKey>;
  if (!key.client_email || !key.private_key) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not a service-account key (missing client_email / private_key).');
  }
  return { client_email: key.client_email, private_key: key.private_key };
}

export function getSheetId(): string {
  const id = process.env.SHEET_ID?.trim();
  if (!id) throw new Error('SHEET_ID is not set.');
  return id;
}

export function getServiceAccountEmail(): string {
  return loadServiceAccount().client_email;
}

export function getSheetsClient(): sheets_v4.Sheets {
  const key = loadServiceAccount();
  const jwt = new auth.JWT({
    email: key.client_email,
    key: key.private_key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  return sheets({ version: 'v4', auth: jwt });
}
