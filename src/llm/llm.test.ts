import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { buildClaudeArgs, classifyClaudeFailure, parseClaudeOutput, parseRetryAfter } from './claude.js';
import { createGeminiProvider, toGeminiSchema } from './gemini.js';
import { backoffMs, completeJson, extractJson } from './index.js';
import { LLMBadOutputError, LLMRateLimitError, LLMUnavailableError } from './types.js';
import type { CompleteJsonOptions, LLMProvider, LLMRequest, ProviderName } from './types.js';

const REQ: LLMRequest = { system: 'Reply with JSON only.', prompt: '{"ping":1}' };
const OPTS: CompleteJsonOptions = { order: ['claude', 'gemini'], models: { claude: 'c-model', gemini: 'g-model' } };

type Step = string | Error;

/** Fake provider replaying scripted replies; records the prompts it received. */
function fake(name: ProviderName, steps: Step[], available = true) {
  const prompts: string[] = [];
  const provider: LLMProvider = {
    name,
    available: () => available,
    async complete(req) {
      prompts.push(req.prompt);
      const step = steps.shift();
      if (step === undefined) throw new Error(`${name}: no more scripted replies`);
      if (step instanceof Error) throw step;
      return { text: step, provider: name, model: `${name}-model` };
    },
  };
  return { provider, prompts };
}

function deps(providers: Partial<Record<ProviderName, LLMProvider>>) {
  const sleeps: number[] = [];
  return {
    sleeps,
    deps: { providers, unavailable: new Set<ProviderName>(), sleep: async (ms: number) => void sleeps.push(ms) },
  };
}

describe('extractJson', () => {
  it('parses pure JSON (object, array, whitespace)', () => {
    assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
    assert.deepEqual(extractJson('  \n[1,2]\n '), [1, 2]);
  });

  it('parses a ```json fenced block, with or without language tag', () => {
    assert.deepEqual(extractJson('Here you go:\n```json\n{"a":[1,{"b":"x"}]}\n```\nThanks'), { a: [1, { b: 'x' }] });
    assert.deepEqual(extractJson('```\n[{"id":"j1"}]\n```'), [{ id: 'j1' }]);
  });

  it('finds exactly one JSON value inside prose, ignoring braces in strings and non-JSON brackets', () => {
    assert.deepEqual(extractJson('Result [see below]: {"t":"a } tricky \\" {","n":2} done.'), { t: 'a } tricky " {', n: 2 });
  });

  it('throws LLMBadOutputError on no JSON, several values, truncated JSON or empty text', () => {
    for (const bad of ['', 'no json here', '{"a":1} and {"b":2}', '{"a":', '```json\n{"a":1}\n```\n```json\n{"b":2}\n```']) {
      assert.throws(() => extractJson(bad), LLMBadOutputError, JSON.stringify(bad));
    }
  });
});

describe('completeJson', () => {
  it('uses the first provider when it works', async () => {
    const c = fake('claude', ['{"pong":1}']);
    const g = fake('gemini', ['{"pong":2}']);
    const res = await completeJson<{ pong: number }>(REQ, OPTS, deps({ claude: c.provider, gemini: g.provider }).deps);
    assert.deepEqual(res, { data: { pong: 1 }, provider: 'claude', model: 'claude-model' });
    assert.equal(g.prompts.length, 0);
  });

  it('respects the order and skips providers that are not available', async () => {
    const c = fake('claude', ['{"from":"claude"}'], false);
    const g = fake('gemini', ['{"from":"gemini"}']);
    const d = deps({ claude: c.provider, gemini: g.provider });
    const res = await completeJson(REQ, OPTS, d.deps);
    assert.equal(res.provider, 'gemini');
    assert.equal(c.prompts.length, 0);
    assert.ok(d.deps.unavailable.has('claude'));
  });

  it('falls back immediately on LLMUnavailableError and remembers it', async () => {
    const c = fake('claude', [new LLMUnavailableError('not logged in')]);
    const g = fake('gemini', ['{"ok":true}', '{"ok":"again"}']);
    const d = deps({ claude: c.provider, gemini: g.provider });
    assert.equal((await completeJson(REQ, OPTS, d.deps)).provider, 'gemini');
    assert.deepEqual(d.sleeps, []);
    // second call in the same run: claude is not tried again
    assert.equal((await completeJson(REQ, OPTS, d.deps)).provider, 'gemini');
    assert.equal(c.prompts.length, 1);
  });

  it('retries a rate limit with backoff (honoring retryAfterMs) then succeeds', async () => {
    const c = fake('claude', [new LLMRateLimitError('429', 20_000), new Error('timed out'), '{"n":3}']);
    const d = deps({ claude: c.provider });
    const res = await completeJson<{ n: number }>(REQ, { ...OPTS, order: ['claude'] }, d.deps);
    assert.deepEqual(res.data, { n: 3 });
    assert.equal(c.prompts.length, 3);
    assert.equal(d.sleeps.length, 2);
    assert.ok(d.sleeps[0]! >= 20_000 && d.sleeps[0]! <= 60_000);
  });

  it('moves to the next provider when retries are exhausted', async () => {
    const c = fake('claude', [new LLMRateLimitError('429'), new LLMRateLimitError('429')]);
    const g = fake('gemini', ['{"via":"gemini"}']);
    const d = deps({ claude: c.provider, gemini: g.provider });
    const res = await completeJson(REQ, { ...OPTS, maxAttempts: 2 }, d.deps);
    assert.equal(res.provider, 'gemini');
    assert.equal(c.prompts.length, 2);
    assert.equal(d.sleeps.length, 1);
  });

  it('does not wait out a long usage limit: goes to the fallback', async () => {
    const c = fake('claude', [new LLMRateLimitError('usage limit', 3 * 3600_000)]);
    const g = fake('gemini', ['{"x":1}']);
    const d = deps({ claude: c.provider, gemini: g.provider });
    assert.equal((await completeJson(REQ, OPTS, d.deps)).provider, 'gemini');
    assert.deepEqual(d.sleeps, []);
  });

  it('does one repair retry on bad JSON, with a note in the prompt', async () => {
    const c = fake('claude', ['Sure! Here is the result.', '```json\n{"fixed":true}\n```']);
    const d = deps({ claude: c.provider });
    const res = await completeJson(REQ, { ...OPTS, order: ['claude'] }, d.deps);
    assert.deepEqual(res.data, { fixed: true });
    assert.equal(c.prompts[0], REQ.prompt);
    assert.match(c.prompts[1]!, /not valid JSON/);
    assert.ok(c.prompts[1]!.startsWith(REQ.prompt));
  });

  it('gives up on a provider after the repair retry also fails, then rethrows the last error class', async () => {
    const c = fake('claude', ['nope', 'still nope']);
    const d = deps({ claude: c.provider });
    await assert.rejects(completeJson(REQ, { ...OPTS, order: ['claude'] }, d.deps), LLMBadOutputError);
    assert.equal(c.prompts.length, 2);
  });

  it('rethrows the last error when every provider fails', async () => {
    const c = fake('claude', [new LLMUnavailableError('no binary')]);
    const g = fake('gemini', [new LLMRateLimitError('quota'), new LLMRateLimitError('quota'), new LLMRateLimitError('quota')]);
    const d = deps({ claude: c.provider, gemini: g.provider });
    await assert.rejects(completeJson(REQ, OPTS, d.deps), (err: unknown) => err instanceof LLMRateLimitError && err.message === 'quota');
    assert.equal(g.prompts.length, 3);
  });

  it('throws LLMUnavailableError when no provider is available', async () => {
    const d = deps({ claude: fake('claude', [], false).provider, gemini: fake('gemini', [], false).provider });
    await assert.rejects(completeJson(REQ, OPTS, d.deps), LLMUnavailableError);
  });

  it('backoff grows exponentially, is capped at 60 s and never below retryAfter', () => {
    const mid = () => 0.5;
    assert.equal(backoffMs(1, undefined, mid), 5_000);
    assert.equal(backoffMs(2, undefined, mid), 10_000);
    assert.equal(backoffMs(10, undefined, mid), 60_000);
    assert.equal(backoffMs(1, 30_000, mid), 30_000);
    assert.equal(backoffMs(1, 600_000, mid), 60_000);
  });
});

describe('claude provider helpers', () => {
  it('builds a tool-less, settings-less print command with the schema', () => {
    const args = buildClaudeArgs('claude-haiku-5-5', '/tmp/s.txt', { type: 'object' });
    assert.deepEqual(args.slice(0, 2), ['-p', '--output-format']);
    assert.equal(args[args.indexOf('--model') + 1], 'claude-haiku-5-5');
    assert.equal(args[args.indexOf('--tools') + 1], '');
    assert.equal(args[args.indexOf('--setting-sources') + 1], '');
    assert.equal(args[args.indexOf('--json-schema') + 1], '{"type":"object"}');
    assert.ok(args.includes('--strict-mcp-config'));
    assert.ok(!buildClaudeArgs('m', 'f').includes('--json-schema'));
  });

  it('reads structured_output, else result, from the success envelope', () => {
    const env = { type: 'result', subtype: 'success', is_error: false, result: '{"pong":1}', structured_output: { pong: 1 } };
    assert.equal(parseClaudeOutput(JSON.stringify(env), '', 0), '{"pong":1}');
    const plain = { type: 'result', subtype: 'success', is_error: false, result: '```json\n{"a":1}\n```' };
    assert.equal(parseClaudeOutput(JSON.stringify(plain), '', 0), plain.result);
  });

  it('maps CLI failures to the contract errors', () => {
    const errEnv = (result: string, status: number | null = null) =>
      JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result, api_error_status: status });
    assert.throws(() => parseClaudeOutput(errEnv("You've hit your limit · resets 3pm"), '', 1), LLMRateLimitError);
    assert.throws(() => parseClaudeOutput(errEnv('API Error', 529), '', 1), LLMRateLimitError);
    assert.throws(() => parseClaudeOutput(errEnv('Not logged in · Please run /login'), '', 1), LLMUnavailableError);
    assert.throws(() => parseClaudeOutput(errEnv('API Error: 401 {"type":"authentication_error"}', 401), '', 1), LLMUnavailableError);
    assert.throws(() => parseClaudeOutput(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true }), '', 1), LLMBadOutputError);
    assert.throws(() => parseClaudeOutput(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '' }), '', 0), LLMBadOutputError);
    assert.throws(() => parseClaudeOutput('plain text', '', 0), LLMBadOutputError);
    const crash = (() => {
      try {
        parseClaudeOutput('', 'API Error: 500 Internal server error', 1);
      } catch (e) {
        return e;
      }
    })();
    assert.ok(crash instanceof Error && !(crash instanceof LLMRateLimitError) && !(crash instanceof LLMUnavailableError));
  });

  it('parses retry hints', () => {
    assert.equal(parseRetryAfter('Please retry after 30 seconds'), 30_000);
    assert.equal(parseRetryAfter('try again in 2 minutes'), 120_000);
    assert.equal(parseRetryAfter('Claude AI usage limit reached|1700003600', 1700000000_000), 3600_000);
    assert.equal(parseRetryAfter('limit reached'), undefined);
    const e = classifyClaudeFailure('rate_limit_error: retry after 7s');
    assert.ok(e instanceof LLMRateLimitError && e.retryAfterMs === 7000);
  });
});

describe('gemini provider', () => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.GEMINI_API_KEY;
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = realKey;
  });

  function stubFetch(responses: { status: number; body: unknown; headers?: Record<string, string> }[]) {
    const calls: { url: string; init: RequestInit }[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = responses.shift()!;
      return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
    }) as typeof fetch;
    return calls;
  }

  it('is unavailable without GEMINI_API_KEY', async () => {
    delete process.env.GEMINI_API_KEY;
    const p = createGeminiProvider('g');
    assert.equal(p.available(), false);
    await assert.rejects(p.complete(REQ), LLMUnavailableError);
  });

  it('sends the key as a header (not in the URL) with JSON mode + schema, and joins non-thought parts', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const calls = stubFetch([{ status: 200, body: { candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: '{"pong":1}' }] } }] } }]);
    const res = await createGeminiProvider('gemini-x').complete({ ...REQ, jsonSchema: { $schema: 'x', type: 'object' } });
    assert.deepEqual(res, { text: '{"pong":1}', provider: 'gemini', model: 'gemini-x' });
    assert.ok(calls[0]!.url.endsWith('/models/gemini-x:generateContent'));
    assert.ok(!calls[0]!.url.includes('test-key'));
    assert.equal((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key'], 'test-key');
    const body = JSON.parse(calls[0]!.init.body as string);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.deepEqual(body.generationConfig.responseJsonSchema, { type: 'object' });
    assert.equal(body.systemInstruction.parts[0].text, REQ.system);
  });

  it('maps HTTP errors and blocked replies', async () => {
    process.env.GEMINI_API_KEY = 'k';
    const p = createGeminiProvider('g');
    stubFetch([{ status: 429, body: { error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ retryDelay: '13s' }] } } }]);
    await assert.rejects(p.complete(REQ), (e: unknown) => e instanceof LLMRateLimitError && e.retryAfterMs === 13_000);
    stubFetch([{ status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'denied' } } }]);
    await assert.rejects(p.complete(REQ), LLMUnavailableError);
    stubFetch([{ status: 400, body: { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid.' } } }]);
    await assert.rejects(p.complete(REQ), LLMUnavailableError);
    stubFetch([{ status: 503, body: { error: { status: 'UNAVAILABLE' } } }]);
    await assert.rejects(p.complete(REQ), (e: unknown) => e instanceof Error && !(e instanceof LLMRateLimitError) && !(e instanceof LLMUnavailableError));
    stubFetch([{ status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } }]);
    await assert.rejects(p.complete(REQ), LLMBadOutputError);
    stubFetch([{ status: 200, body: { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] } }]);
    await assert.rejects(p.complete(REQ), LLMBadOutputError);
  });

  it('retries once without the schema when Gemini rejects it', async () => {
    process.env.GEMINI_API_KEY = 'k';
    const calls = stubFetch([
      { status: 400, body: { error: { status: 'INVALID_ARGUMENT', message: 'Invalid JSON payload: response_json_schema ...' } } },
      { status: 200, body: { candidates: [{ content: { parts: [{ text: '[]' }] } }] } },
    ]);
    const res = await createGeminiProvider('g').complete({ ...REQ, jsonSchema: { type: 'array' } });
    assert.equal(res.text, '[]');
    assert.equal(JSON.parse(calls[1]!.init.body as string).generationConfig.responseJsonSchema, undefined);
  });

  it('strips $schema/$id recursively', () => {
    assert.deepEqual(toGeminiSchema({ $schema: 's', type: 'object', properties: { a: { $id: 'i', type: 'string' } } }), {
      type: 'object',
      properties: { a: { type: 'string' } },
    });
  });
});
