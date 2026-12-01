import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LLMBadOutputError, LLMRateLimitError, LLMUnavailableError } from './types.js';
import type { LLMProvider, LLMRequest, LLMResponse } from './types.js';

/**
 * Claude via the Claude Code CLI in headless mode (`claude -p`), authenticated with CLAUDE_CODE_OAUTH_TOKEN in CI
 * (Pro plan Agent SDK credit) or with whatever login the local CLI has. No tools, no MCP, no settings, no CLAUDE.md:
 * the process runs in os.tmpdir() with a replaced system prompt. The prompt goes through stdin (no command-line limit);
 * the system prompt through a temp file. Errors are mapped to the contract classes; anything else (timeout, crash,
 * 5xx) is a plain Error that completeJson treats as transient.
 */
const DEFAULT_TIMEOUT_MS = 180_000;
const MAX_TURNS = '3'; // --json-schema uses a synthetic StructuredOutput tool call: 2 turns observed

export interface ClaudeBin {
  path: string;
}

let cachedBin: ClaudeBin | null | undefined;

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** npm's claude.cmd shim only forwards to the native exe; spawn the exe directly (no shell, safe argument quoting). */
function exeFromCmdShim(cmdPath: string): string | undefined {
  const exe = path.join(path.dirname(cmdPath), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  return isFile(exe) ? exe : undefined;
}

/** Finds the CLI: env CLAUDE_BIN, else PATH (claude.exe / npm claude.cmd shim on Windows, claude elsewhere). Cached. */
export function resolveClaudeBin(refresh = false): ClaudeBin | undefined {
  if (cachedBin !== undefined && !refresh) return cachedBin ?? undefined;
  cachedBin = findBin() ?? null;
  return cachedBin ?? undefined;
}

function findBin(): ClaudeBin | undefined {
  const win = process.platform === 'win32';
  const override = process.env.CLAUDE_BIN?.trim();
  if (override) {
    if (win && /\.(cmd|bat)$/i.test(override)) {
      const exe = exeFromCmdShim(override);
      return exe ? { path: exe } : undefined;
    }
    return isFile(override) ? { path: override } : undefined;
  }
  const dirs = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    if (win) {
      const exe = path.join(dir, 'claude.exe');
      if (isFile(exe)) return { path: exe };
      const cmd = path.join(dir, 'claude.cmd');
      if (existsSync(cmd)) {
        const fromShim = exeFromCmdShim(cmd);
        if (fromShim) return { path: fromShim };
      }
    } else {
      const bin = path.join(dir, 'claude');
      if (isFile(bin)) return { path: bin };
    }
  }
  return undefined;
}

export function buildClaudeArgs(model: string, systemPromptFile: string, jsonSchema?: Record<string, unknown>): string[] {
  const args = [
    '-p',
    '--output-format', 'json',
    '--model', model,
    '--system-prompt-file', systemPromptFile,
    '--tools', '', // no built-in tools at all
    '--strict-mcp-config', // no MCP servers (none passed via --mcp-config)
    '--setting-sources', '', // ignore user/project/local settings files (auth is unaffected)
    '--no-session-persistence',
    '--max-turns', MAX_TURNS,
  ];
  if (jsonSchema) args.push('--json-schema', JSON.stringify(jsonSchema));
  return args;
}

const DURATION_UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

/** Best-effort retry hint: "retry after 30s", "try again in 5 minutes", "limit reached|1717000000" (epoch seconds). */
export function parseRetryAfter(text: string, now = Date.now()): number | undefined {
  const epoch = /\|(\d{10})\b/.exec(text);
  if (epoch) return Math.max(0, Number(epoch[1]) * 1000 - now);
  const m = /(?:retry|try again)\D{0,20}?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)\b/i.exec(text);
  if (!m) return undefined;
  const unit = m[2]!.toLowerCase();
  const key = unit.startsWith('ms') || unit.startsWith('milli') ? 'ms' : unit[0]!;
  return Math.round(Number(m[1]) * (DURATION_UNITS[key] ?? 1000));
}

const RATE_RE = /rate.?limit|usage limit|hit your limit|limit reached|limit will reset|overloaded|too many requests|quota|\b429\b|\b529\b/i;
const AUTH_RE =
  /not logged in|please run \/login|invalid api key|invalid bearer|authentication|unauthori[sz]ed|oauth token|token (?:has )?(?:expired|been revoked)|credit balance|forbidden|\b401\b|\b403\b/i;

/** Maps a CLI failure message (+ HTTP status if the envelope gives one) to the contract error classes. */
export function classifyClaudeFailure(message: string, status?: number | null): Error {
  const msg = `Claude CLI: ${message.trim().slice(0, 500) || 'unknown error'}`;
  if (status === 429 || status === 529 || RATE_RE.test(message)) return new LLMRateLimitError(msg, parseRetryAfter(message));
  if (status === 401 || status === 403 || AUTH_RE.test(message)) return new LLMUnavailableError(msg);
  return new Error(msg); // 5xx, crash, unknown: transient
}

interface ClaudeEnvelope {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  api_error_status?: number | null;
  errors?: string[];
}

function parseEnvelope(stdout: string): ClaudeEnvelope | undefined {
  const trimmed = stdout.trim();
  const candidates = [trimmed, ...trimmed.split(/\r?\n/).reverse()];
  for (const c of candidates) {
    if (!c.startsWith('{')) continue;
    try {
      const v = JSON.parse(c) as ClaudeEnvelope;
      if (v && typeof v === 'object' && (v.type === 'result' || 'is_error' in v || 'result' in v)) return v;
    } catch {
      /* next */
    }
  }
  return undefined;
}

/** Turns the CLI's output into the reply text, or throws a contract error. Exported for tests. */
export function parseClaudeOutput(stdout: string, stderr: string, exitCode: number | null): string {
  const env = parseEnvelope(stdout);
  if (!env) {
    const detail = `${stderr}\n${stdout}`.trim();
    if (exitCode !== 0) throw classifyClaudeFailure(detail || `exit code ${exitCode}`);
    throw new LLMBadOutputError('Claude CLI: output is not a JSON envelope', stdout.slice(0, 2000));
  }
  if (env.is_error || (env.subtype && env.subtype !== 'success')) {
    const detail = [env.subtype, env.result, ...(env.errors ?? []), stderr].filter(Boolean).join(' | ');
    if (env.subtype === 'error_max_turns' || env.subtype === 'error_max_structured_output_retries') {
      throw new LLMBadOutputError(`Claude CLI: ${env.subtype}`, env.result);
    }
    throw classifyClaudeFailure(detail, env.api_error_status);
  }
  const text = env.structured_output !== undefined && env.structured_output !== null
    ? JSON.stringify(env.structured_output)
    : (env.result ?? '');
  if (!text.trim()) throw new LLMBadOutputError('Claude CLI: empty result', stdout.slice(0, 2000));
  return text;
}

interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

function run(bin: string, args: string[], input: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: os.tmpdir(), // keep this project's CLAUDE.md / memory out of the context
      env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC ?? '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() => reject(new Error(`Claude CLI: timed out after ${timeoutMs} ms`)));
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', (err: NodeJS.ErrnoException) => {
      finish(() =>
        reject(err.code === 'ENOENT' || err.code === 'EACCES'
          ? new LLMUnavailableError(`Claude CLI: cannot run ${bin} (${err.code})`)
          : new Error(`Claude CLI: ${err.message}`)),
      );
    });
    child.on('close', (code) => finish(() => resolve({ stdout, stderr, code })));
    child.stdin.on('error', () => {}); // EPIPE if the CLI exits early; the close handler reports it
    child.stdin.end(input, 'utf8');
  });
}

export function createClaudeProvider(model: string): LLMProvider {
  return {
    name: 'claude',
    available: () => resolveClaudeBin() !== undefined,
    async complete(req: LLMRequest): Promise<LLMResponse> {
      const bin = resolveClaudeBin();
      if (!bin) throw new LLMUnavailableError('Claude CLI not found (install @anthropic-ai/claude-code or set CLAUDE_BIN)');
      if (!req.prompt.trim()) throw new Error('Claude CLI: empty prompt');
      const dir = mkdtempSync(path.join(os.tmpdir(), 'jh-claude-'));
      try {
        const sysFile = path.join(dir, 'system.txt');
        writeFileSync(sysFile, req.system, 'utf8');
        const out = await run(bin.path, buildClaudeArgs(model, sysFile, req.jsonSchema), req.prompt, req.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        return { text: parseClaudeOutput(out.stdout, out.stderr, out.code), provider: 'claude', model };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
