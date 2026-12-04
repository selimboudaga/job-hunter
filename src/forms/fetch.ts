/**
 * Polite HTTP for the form reader: one request at a time per host with a pause, results cached per URL for the run,
 * robots.txt respected for HTML pages. Public pages and public job-board APIs only: never a login, never a bot check.
 */
import { HttpError, fetchText } from '../lib/http.js';

export interface FormFetcher {
  /** Text of the URL, or undefined on 404/410 (job closed / board unknown). Throws on other failures. */
  text(url: string, opts?: { robots?: boolean; accept?: string }): Promise<string | undefined>;
  json<T>(url: string): Promise<T | undefined>;
}

const HOST_GAP_MS = 700;

/** Minimal robots.txt check (User-agent: * group, Allow/Disallow prefixes with * and $, longest rule wins). */
export function robotsAllows(robotsTxt: string, path: string): boolean {
  const rules: Array<{ allow: boolean; re: RegExp; len: number }> = [];
  let inStar = false;
  let groupHasRules = false;
  for (const line of robotsTxt.split(/\r?\n/)) {
    const clean = line.replace(/#.*/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(clean);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === 'user-agent') {
      if (groupHasRules) {
        inStar = false;
        groupHasRules = false;
      }
      if (value === '*') inStar = true;
      continue;
    }
    if (key !== 'allow' && key !== 'disallow') continue;
    groupHasRules = true;
    if (!inStar || !value) continue;
    const anchored = value.endsWith('$');
    const body = anchored ? value.slice(0, -1) : value;
    const re = new RegExp(`^${body.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}${anchored ? '$' : ''}`);
    rules.push({ allow: key === 'allow', re, len: value.length });
  }
  let best: { allow: boolean; len: number } | undefined;
  for (const r of rules) {
    if (r.re.test(path) && (!best || r.len > best.len || (r.len === best.len && r.allow))) best = r;
  }
  return best ? best.allow : true;
}

export function createFetcher(deps: { fetchText?: typeof fetchText; sleep?: (ms: number) => Promise<void> } = {}): FormFetcher {
  const get = deps.fetchText ?? fetchText;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const cache = new Map<string, Promise<string | undefined>>();
  const robots = new Map<string, Promise<string>>();
  const lastHit = new Map<string, number>();

  async function polite(url: string, accept: string): Promise<string | undefined> {
    const host = new URL(url).host;
    const wait = (lastHit.get(host) ?? 0) + HOST_GAP_MS - Date.now();
    lastHit.set(host, Date.now() + Math.max(0, wait));
    if (wait > 0) await sleep(wait);
    try {
      return await get(url, { timeoutMs: 20_000, retries: 1, headers: { Accept: accept } });
    } catch (err) {
      if (err instanceof HttpError && (err.status === 404 || err.status === 410)) return undefined;
      throw err;
    }
  }

  async function allowed(url: string): Promise<boolean> {
    const u = new URL(url);
    let txt = robots.get(u.origin);
    if (!txt) {
      txt = polite(`${u.origin}/robots.txt`, 'text/plain').then((t) => t ?? '', () => '');
      robots.set(u.origin, txt);
    }
    return robotsAllows(await txt, u.pathname + u.search);
  }

  const fetcher: FormFetcher = {
    async text(url, opts = {}) {
      const key = `${opts.accept ?? ''}|${url}`;
      let p = cache.get(key);
      if (!p) {
        p = (async () => {
          if (opts.robots && !(await allowed(url))) throw new Error(`robots.txt disallows ${url}`);
          return polite(url, opts.accept ?? 'text/html,application/xhtml+xml');
        })();
        cache.set(key, p);
        p.catch(() => cache.delete(key));
      }
      return p;
    },
    async json<T>(url: string) {
      const t = await fetcher.text(url, { accept: 'application/json' });
      if (t === undefined) return undefined;
      try {
        return JSON.parse(t) as T;
      } catch {
        return undefined;
      }
    },
  };
  return fetcher;
}
