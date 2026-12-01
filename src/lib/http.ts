/** Polite HTTP client: identifies itself, times out, retries 429/5xx/network errors with backoff. No personal data sent. */
const USER_AGENT = 'Mozilla/5.0 (compatible; job-hunter/0.1; personal job search)';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly retryable: boolean,
  ) {
    super(`HTTP ${status} for ${url}`);
  }
}

export interface FetchOptions {
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  const { timeoutMs = 30_000, retries = 2 } = opts;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...opts.headers },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'follow',
      });
      if (!res.ok) throw new HttpError(res.status, url, res.status === 429 || res.status >= 500);
      return await res.text();
    } catch (err) {
      lastError = err;
      const retryable = !(err instanceof HttpError) || err.retryable;
      if (!retryable || attempt === retries) break;
      await sleep(1000 * 2 ** attempt * (1 + Math.random()));
    }
  }
  throw lastError;
}

export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const text = await fetchText(url, { ...opts, headers: { Accept: 'application/json', ...opts.headers } });
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON from ${url}: ${text.slice(0, 120)}`);
  }
}
