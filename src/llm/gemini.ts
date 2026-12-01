import { LLMBadOutputError, LLMRateLimitError, LLMUnavailableError } from './types.js';
import type { LLMProvider, LLMRequest, LLMResponse } from './types.js';

/**
 * Gemini API (fallback): REST generateContent, key in the x-goog-api-key header (never in the URL), JSON mode with
 * the request's JSON Schema passed as `responseJsonSchema`. If Gemini rejects the schema (400), the call is repeated
 * once without it (the system prompt describes the shape anyway).
 */
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_TIMEOUT_MS = 180_000;

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: GeminiErrorBody['error'];
}

interface GeminiErrorBody {
  error?: { code?: number; message?: string; status?: string; details?: { '@type'?: string; retryDelay?: string }[] };
}

/** Drops JSON Schema meta keys Gemini does not need ($schema, $id); everything else is passed as is. */
export function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).filter(([k]) => k !== '$schema' && k !== '$id').map(([k, x]) => [k, strip(x)]),
      );
    }
    return v;
  };
  return strip(schema) as Record<string, unknown>;
}

function retryDelayMs(res: Response, body: GeminiErrorBody): number | undefined {
  const header = Number(res.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  for (const d of body.error?.details ?? []) {
    const m = /^(\d+(?:\.\d+)?)s$/.exec(d.retryDelay ?? '');
    if (m) return Math.round(Number(m[1]) * 1000);
  }
  return undefined;
}

class SchemaRejected extends Error {}

function httpError(res: Response, body: GeminiErrorBody, withSchema: boolean): Error {
  const status = body.error?.status ?? '';
  const msg = `Gemini HTTP ${res.status} ${status}: ${(body.error?.message ?? 'no message').slice(0, 300)}`;
  if (res.status === 429 || status === 'RESOURCE_EXHAUSTED') return new LLMRateLimitError(msg, retryDelayMs(res, body));
  if (res.status >= 500) return new Error(msg); // transient
  if (res.status === 401 || res.status === 403 || status === 'UNAUTHENTICATED' || status === 'PERMISSION_DENIED') {
    return new LLMUnavailableError(msg);
  }
  if (/api key/i.test(body.error?.message ?? '')) return new LLMUnavailableError(msg); // bad key comes back as 400
  if (res.status === 400 && withSchema && /schema/i.test(body.error?.message ?? '')) return new SchemaRejected(msg);
  return new LLMUnavailableError(msg); // other 4xx (unknown model, bad request): retrying will not help
}

async function call(model: string, key: string, req: LLMRequest, withSchema: boolean): Promise<string> {
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      ...(withSchema && req.jsonSchema ? { responseJsonSchema: toGeminiSchema(req.jsonSchema) } : {}),
    },
  };
  let res: Response;
  try {
    res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const name = (err as Error).name;
    throw new Error(name === 'TimeoutError' || name === 'AbortError' ? `Gemini: timed out after ${timeoutMs} ms` : `Gemini: ${(err as Error).message}`);
  }
  const data = (await res.json().catch(() => ({}))) as GeminiResponse;
  if (!res.ok) throw httpError(res, data, withSchema);
  if (data.promptFeedback?.blockReason) throw new LLMBadOutputError(`Gemini: prompt blocked (${data.promptFeedback.blockReason})`);
  const cand = data.candidates?.[0];
  if (!cand) throw new LLMBadOutputError('Gemini: no candidates');
  const text = (cand.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  if (!text.trim()) throw new LLMBadOutputError(`Gemini: empty reply (finishReason ${cand.finishReason ?? 'unknown'})`);
  return text;
}

export function createGeminiProvider(model: string): LLMProvider {
  return {
    name: 'gemini',
    available: () => Boolean(process.env.GEMINI_API_KEY?.trim()),
    async complete(req: LLMRequest): Promise<LLMResponse> {
      const key = process.env.GEMINI_API_KEY?.trim();
      if (!key) throw new LLMUnavailableError('GEMINI_API_KEY not set');
      try {
        return { text: await call(model, key, req, true), provider: 'gemini', model };
      } catch (err) {
        if (!(err instanceof SchemaRejected)) throw err;
        return { text: await call(model, key, req, false), provider: 'gemini', model };
      }
    },
  };
}
