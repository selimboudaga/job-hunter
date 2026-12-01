/**
 * Uploads a PDF to Selim's Drive through the Apps Script web app (apps-script/Code.gs, runs as him).
 * No Drive API, no service-account storage.
 *
 * Protocol: POST JSON { token, fileName, mimeType, dataBase64 } to APPS_SCRIPT_URL (…/exec).
 * Apps Script answers a POST with a 302 to script.googleusercontent.com, where the JSON result is served to a GET.
 * Node's fetch would follow that 302 as a GET too (Fetch spec), but the redirect is handled explicitly here so that
 * a failure on the GET leg retries only the GET: re-POSTing would save the file twice.
 *
 * Never logs or throws the token, the URL or the PDF.
 */
import type { DriveUploader } from '../letters/types.js';

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // same limit as Code.gs
const TIMEOUT_MS = 60_000;
const RETRIES = 2;

export interface DriveUploaderDeps {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  sleep?: (ms: number) => Promise<void>;
}

export class DriveUploadError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'DriveUploadError';
  }
}

/** Safe Drive file name: no path separators / reserved or control chars, collapsed spaces, ≤ 120 chars, ".pdf" kept. */
export function sanitizeFileName(name: string, maxLength = 120): string {
  let base = name
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .trim();
  const hasPdf = /\.pdf$/i.test(base);
  if (hasPdf) base = base.slice(0, -4);
  base = base.replace(/^[\s.\-]+|[\s.\-]+$/g, '');
  if (!base) base = 'document';
  const ext = '.pdf';
  const chars = Array.from(base); // don't split surrogate pairs
  if (chars.length > maxLength - ext.length) base = chars.slice(0, maxLength - ext.length).join('').trimEnd();
  return base + ext;
}

interface UploadResponse {
  ok?: boolean;
  fileId?: string;
  url?: string;
  error?: string;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createDriveUploader(deps: DriveUploaderDeps = {}): DriveUploader {
  const doFetch = deps.fetch ?? fetch;
  const env = deps.env ?? process.env;
  const sleep = deps.sleep ?? defaultSleep;

  const config = () => {
    const url = env.APPS_SCRIPT_URL?.trim();
    const token = env.APPS_SCRIPT_TOKEN?.trim();
    return url && token ? { url, token } : null;
  };

  /** Runs `fn` with up to RETRIES retries on network errors, timeouts and 5xx/429. */
  async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastError = err;
        const retryable = !(err instanceof DriveUploadError) || err.retryable;
        if (!retryable || attempt === RETRIES) break;
        await sleep(1000 * 2 ** attempt * (1 + Math.random()));
      }
    }
    if (lastError instanceof DriveUploadError) throw lastError;
    // Network/timeout errors: keep only the message (no request details).
    const msg = lastError instanceof Error ? `${lastError.name}: ${lastError.message}` : String(lastError);
    throw new DriveUploadError(`Drive upload failed after ${RETRIES + 1} attempts (${msg})`);
  }

  const httpError = (status: number, leg: string) =>
    new DriveUploadError(`Apps Script ${leg} returned HTTP ${status}`, status === 429 || status >= 500);

  async function readResult(res: Response): Promise<{ fileId: string; url: string }> {
    const text = await res.text();
    let body: UploadResponse;
    try {
      body = JSON.parse(text) as UploadResponse;
    } catch {
      // Typically Google's HTML error/login page: the deployment is not "Anyone" or the script threw.
      const title = /<title>([^<]*)<\/title>/i.exec(text)?.[1]?.trim();
      throw new DriveUploadError(`Apps Script returned non-JSON (${title ?? text.slice(0, 80).replace(/\s+/g, ' ')})`);
    }
    if (body.ok === true && typeof body.fileId === 'string' && body.fileId && typeof body.url === 'string') {
      return { fileId: body.fileId, url: body.url };
    }
    throw new DriveUploadError(`Apps Script upload rejected: ${body.error ?? 'unknown error'}`);
  }

  return {
    available: () => config() !== null,

    async upload(fileName: string, pdf: Uint8Array): Promise<{ fileId: string; url: string }> {
      const cfg = config();
      if (!cfg) throw new DriveUploadError('APPS_SCRIPT_URL / APPS_SCRIPT_TOKEN are not set');
      if (pdf.byteLength === 0 || pdf.byteLength >= MAX_PDF_BYTES) {
        throw new DriveUploadError(`PDF size ${pdf.byteLength} bytes is out of range (0, ${MAX_PDF_BYTES})`);
      }
      const payload = JSON.stringify({
        token: cfg.token,
        fileName: sanitizeFileName(fileName),
        mimeType: 'application/pdf',
        dataBase64: Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).toString('base64'),
      });

      // Leg 1: POST, redirect handled manually.
      const first = await withRetry(async (): Promise<{ location: string } | { response: Response }> => {
        const res = await doFetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          await res.body?.cancel().catch(() => {});
          if (!location) throw new DriveUploadError(`Apps Script redirect ${res.status} without Location`);
          return { location: new URL(location, cfg.url).href };
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          throw httpError(res.status, 'POST');
        }
        return { response: res };
      });
      if ('response' in first) return readResult(first.response);

      // Leg 2: GET the result page (script.googleusercontent.com/macros/echo?…). Safe to retry.
      return withRetry(async () => {
        const res = await doFetch(first.location, {
          method: 'GET',
          redirect: 'follow',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          throw httpError(res.status, 'result GET');
        }
        return readResult(res);
      });
    },
  };
}
