import { createClaudeProvider } from './claude.js';
import { createGeminiProvider } from './gemini.js';
import { LLMBadOutputError, LLMRateLimitError, LLMUnavailableError } from './types.js';
import type { CompleteJsonOptions, CompleteJsonResult, LLMProvider, LLMRequest, ProviderName } from './types.js';

export * from './types.js';

export const DEFAULT_MODELS: Record<ProviderName, string> = {
  claude: 'claude-haiku-5-5',
  gemini: 'gemini-3.5-flash-lite',
};

const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 60_000;
/** A retry hint longer than this is a usage/quota window, not a burst limit: go to the next provider instead. */
const LONG_LIMIT_MS = 10 * 60_000;

const providerCache = new Map<string, LLMProvider>();

export function getProvider(name: ProviderName, model: string = DEFAULT_MODELS[name]): LLMProvider {
  const key = `${name}:${model}`;
  let p = providerCache.get(key);
  if (!p) {
    p = name === 'claude' ? createClaudeProvider(model) : createGeminiProvider(model);
    providerCache.set(key, p);
  }
  return p;
}

/**
 * Parses a model reply as one JSON value: pure JSON, a single ```json fenced block, or prose around exactly one
 * top-level JSON object/array. Anything else throws LLMBadOutputError (with the raw text).
 */
export function extractJson(text: string): unknown {
  const raw = text ?? '';
  const trimmed = raw.trim();
  if (!trimmed) throw new LLMBadOutputError('Empty reply', raw);
  try {
    return JSON.parse(trimmed);
  } catch {
    /* not pure JSON */
  }
  const fenced: unknown[] = [];
  for (const m of trimmed.matchAll(/```[a-zA-Z]*[^\S\n]*\n?([\s\S]*?)```/g)) {
    try {
      fenced.push(JSON.parse(m[1]!.trim()));
    } catch {
      /* not JSON */
    }
  }
  if (fenced.length === 1) return fenced[0];
  if (fenced.length > 1) throw new LLMBadOutputError(`Reply has ${fenced.length} JSON code blocks, expected one`, raw);

  const found: unknown[] = [];
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch !== '{' && ch !== '[') {
      i++;
      continue;
    }
    const end = matchingEnd(trimmed, i);
    if (end !== -1) {
      try {
        found.push(JSON.parse(trimmed.slice(i, end + 1)));
        i = end + 1;
        continue;
      } catch {
        /* e.g. "[see below]": keep scanning inside */
      }
    }
    i++;
  }
  if (found.length === 1) return found[0];
  throw new LLMBadOutputError(
    found.length ? `Reply has ${found.length} JSON values, expected one` : 'Reply contains no JSON object or array',
    raw,
  );
}

/** Index of the bracket closing the one at `start` (string-aware), or -1. */
function matchingEnd(s: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export interface CompleteJsonDeps {
  /** Replace providers (tests). Missing names fall back to the real providers. */
  providers?: Partial<Record<ProviderName, LLMProvider>>;
  /** Replace the backoff sleep (tests). */
  sleep?: (ms: number) => Promise<void>;
  /** Providers known to be unavailable; defaults to a process-wide set. */
  unavailable?: Set<ProviderName>;
  /** Progress/diagnostics (no secrets are ever passed). */
  log?: (msg: string) => void;
}

const unavailableForRun = new Set<ProviderName>();
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function backoffMs(attempt: number, retryAfterMs?: number, random = Math.random): number {
  const exp = BACKOFF_BASE_MS * 2 ** (attempt - 1);
  const jittered = exp * (0.5 + random()); // 0.5x .. 1.5x
  return Math.min(BACKOFF_CAP_MS, Math.max(retryAfterMs ?? 0, jittered));
}

const REPAIR_NOTE =
  '\n\nIMPORTANT: your previous reply was not valid JSON. Reply again with ONLY the JSON value described in the instructions: no prose, no code fences.';

/** Tries providers in order with retries/backoff, one repair retry on bad JSON, fallback on unavailable. */
export async function completeJson<T>(
  req: LLMRequest,
  opts: CompleteJsonOptions,
  deps: CompleteJsonDeps = {},
): Promise<CompleteJsonResult<T>> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const sleep = deps.sleep ?? defaultSleep;
  const unavailable = deps.unavailable ?? unavailableForRun;
  const log = deps.log ?? (() => {});
  let lastError: unknown;

  for (const name of [...new Set(opts.order)]) {
    if (unavailable.has(name)) continue;
    const provider = deps.providers?.[name] ?? getProvider(name, opts.models[name]);
    if (!provider.available()) {
      unavailable.add(name);
      lastError = new LLMUnavailableError(`${name}: provider not available (missing binary or API key)`);
      log(`${name}: not available, skipped`);
      continue;
    }
    let current = req;
    let repaired = false;
    let failures = 0;
    for (;;) {
      try {
        const res = await provider.complete(current);
        return { data: extractJson(res.text) as T, provider: res.provider, model: res.model };
      } catch (err) {
        lastError = err;
        if (err instanceof LLMUnavailableError) {
          unavailable.add(name);
          log(`${name}: unavailable for this run (${err.message})`);
          break;
        }
        if (err instanceof LLMBadOutputError) {
          if (repaired) break;
          repaired = true;
          current = { ...req, prompt: req.prompt + REPAIR_NOTE };
          log(`${name}: reply was not valid JSON, repair retry`);
          continue;
        }
        failures++;
        const retryAfter = err instanceof LLMRateLimitError ? err.retryAfterMs : undefined;
        if (failures >= maxAttempts) break;
        if (retryAfter !== undefined && retryAfter > LONG_LIMIT_MS) {
          log(`${name}: limited for ${Math.round(retryAfter / 60_000)} min, moving on`);
          break;
        }
        const wait = backoffMs(failures, retryAfter);
        log(`${name}: ${(err as Error).message ?? err} → retry ${failures + 1}/${maxAttempts} in ${Math.round(wait / 1000)} s`);
        await sleep(wait);
      }
    }
  }
  throw lastError ?? new LLMUnavailableError(`No LLM provider available (order: ${opts.order.join(', ') || 'empty'})`);
}
