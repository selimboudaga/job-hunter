/**
 * CONTRACT (shared by the LLM providers and the scorer). Do not change without updating both sides.
 *
 * Providers: Claude via the Claude Code CLI in headless mode (`claude -p`, auth CLAUDE_CODE_OAUTH_TOKEN, Pro plan
 * credit) = primary; Gemini API (GEMINI_API_KEY) = fallback. Both return raw text that must be one JSON value.
 */

export type ProviderName = 'claude' | 'gemini';

export interface LLMRequest {
  /** Stable instructions (rubric, profile, output rules). */
  system: string;
  /** The variable part (the jobs to score). */
  prompt: string;
  /** JSON Schema of the expected reply. Enforced by providers that support it, always also described in `system`. */
  jsonSchema?: Record<string, unknown>;
  /** Hard timeout for one attempt (default 180 s). */
  timeoutMs?: number;
}

export interface LLMResponse {
  text: string;
  provider: ProviderName;
  model: string;
}

/** 429 / quota / overload: worth retrying later (with backoff) or on the fallback provider. */
export class LLMRateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'LLMRateLimitError';
  }
}

/** Not configured / auth failed / binary missing: skip this provider for the rest of the run. */
export class LLMUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LLMUnavailableError';
  }
}

/** The reply was not valid JSON (or not the expected shape) even after one repair attempt. */
export class LLMBadOutputError extends Error {
  constructor(
    message: string,
    readonly raw?: string,
  ) {
    super(message);
    this.name = 'LLMBadOutputError';
  }
}

export interface LLMProvider {
  readonly name: ProviderName;
  /** Cheap check (env var / binary present). */
  available(): boolean;
  complete(req: LLMRequest): Promise<LLMResponse>;
}

export interface CompleteJsonOptions {
  /** Provider order, e.g. ['claude', 'gemini'] from config llm_primary / llm_fallback. */
  order: ProviderName[];
  /** Model ids from config (claude_model / gemini_model). */
  models: { claude: string; gemini: string };
  /** Attempts per provider for rate limits / transient errors (default 3, exponential backoff with jitter). */
  maxAttempts?: number;
}

export interface CompleteJsonResult<T> {
  data: T;
  provider: ProviderName;
  model: string;
}

/**
 * Implemented in src/llm/index.ts:
 *   completeJson<T>(req: LLMRequest, opts: CompleteJsonOptions): Promise<CompleteJsonResult<T>>
 * Tries providers in order; retries LLMRateLimitError with backoff; moves to the next provider on
 * LLMUnavailableError or exhausted retries; parses the reply as JSON (tolerates ```json fences and text around one
 * JSON value). Throws the last error if every provider fails.
 */
export type CompleteJson = <T>(req: LLMRequest, opts: CompleteJsonOptions) => Promise<CompleteJsonResult<T>>;
