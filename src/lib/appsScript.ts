/**
 * Generic call to the Apps Script web app (apps-script/Code.gs, runs as Selim): POST { token, action, ...payload }.
 * Same transport as src/drive/upload.ts: Apps Script answers a POST with a 302 to script.googleusercontent.com where
 * the JSON result is served to a GET; the redirect is handled explicitly so a failing GET leg retries only the GET.
 * Retries network errors, timeouts, 429 and 5xx only. Never logs or throws the token or the URL.
 *
 * Env: APPS_SCRIPT_URL (web app /exec URL), APPS_SCRIPT_TOKEN (shared secret).
 */
const DEFAULT_TIMEOUT_MS = 90_000;
const RETRIES = 2;

export interface AppsScriptDeps {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export class AppsScriptError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'AppsScriptError';
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function appsScriptConfig(env: Record<string, string | undefined>): { url: string; token: string } | null {
  const url = env.APPS_SCRIPT_URL?.trim();
  const token = env.APPS_SCRIPT_TOKEN?.trim();
  return url && token ? { url, token } : null;
}

/** True when APPS_SCRIPT_URL and APPS_SCRIPT_TOKEN are both set. */
export function appsScriptConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return appsScriptConfig(env) !== null;
}

/**
 * Calls `action` on the web app and returns its JSON body (which includes ok: true).
 * Throws AppsScriptError on { ok: false }, non-JSON answers, HTTP errors and after the retries.
 */
export async function callAppsScript<T>(action: string, payload: object, deps: AppsScriptDeps = {}): Promise<T & { ok: true }> {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cfg = appsScriptConfig(deps.env ?? process.env);
  if (!cfg) throw new AppsScriptError('APPS_SCRIPT_URL / APPS_SCRIPT_TOKEN are not set');
  // token and action last: the payload cannot override them
  const body = JSON.stringify({ ...payload, token: cfg.token, action });

  async function withRetry<R>(fn: () => Promise<R>): Promise<R> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastError = err;
        const retryable = !(err instanceof AppsScriptError) || err.retryable;
        if (!retryable || attempt === RETRIES) break;
        await sleep(1000 * 2 ** attempt * (1 + Math.random()));
      }
    }
    if (lastError instanceof AppsScriptError) throw lastError;
    // Network/timeout errors: keep only the message (no request details).
    const msg = lastError instanceof Error ? `${lastError.name}: ${lastError.message}` : String(lastError);
    throw new AppsScriptError(`Apps Script "${action}" failed after ${RETRIES + 1} attempts (${msg})`);
  }

  const httpError = (status: number, leg: string) =>
    new AppsScriptError(`Apps Script "${action}" ${leg} returned HTTP ${status}`, status === 429 || status >= 500);

  async function readResult(res: Response): Promise<T & { ok: true }> {
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Typically Google's HTML error/login page: the deployment is not "Anyone" or the script threw.
      const title = /<title>([^<]*)<\/title>/i.exec(text)?.[1]?.trim();
      throw new AppsScriptError(`Apps Script "${action}" returned non-JSON (${title ?? text.slice(0, 80).replace(/\s+/g, ' ')})`);
    }
    const obj = (parsed && typeof parsed === 'object' ? parsed : {}) as { ok?: unknown; error?: unknown };
    if (obj.ok === true) return parsed as T & { ok: true };
    throw new AppsScriptError(`Apps Script "${action}" rejected: ${typeof obj.error === 'string' ? obj.error : 'unknown error'}`);
  }

  // Leg 1: POST, redirect handled manually.
  const first = await withRetry(async (): Promise<{ location: string } | { response: Response }> => {
    const res = await doFetch(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) throw new AppsScriptError(`Apps Script "${action}" redirect ${res.status} without Location`);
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
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw httpError(res.status, 'result GET');
    }
    return readResult(res);
  });
}
