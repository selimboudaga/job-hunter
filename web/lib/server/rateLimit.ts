/**
 * Login brute-force guard: MAX_FAILURES wrong passcodes from one IP within WINDOW_MS -> blocked until the window ends.
 * In-memory: per serverless instance and reset on cold start. Good enough for a single-user app (an attacker hitting
 * several instances still gets only a handful of tries each); use a shared store (e.g. Upstash/Vercel KV) for more.
 */
export const MAX_FAILURES = 5;
export const WINDOW_MS = 15 * 60 * 1000;

interface Entry {
  first: number;
  count: number;
}

export class LoginLimiter {
  private readonly entries = new Map<string, Entry>();

  private entry(ip: string, now: number): Entry | undefined {
    const e = this.entries.get(ip);
    if (e && now - e.first >= WINDOW_MS) {
      this.entries.delete(ip);
      return undefined;
    }
    return e;
  }

  isBlocked(ip: string, now = Date.now()): boolean {
    return (this.entry(ip, now)?.count ?? 0) >= MAX_FAILURES;
  }

  /** Seconds until the block ends (0 if not blocked). */
  retryAfter(ip: string, now = Date.now()): number {
    const e = this.entry(ip, now);
    return e && e.count >= MAX_FAILURES ? Math.ceil((e.first + WINDOW_MS - now) / 1000) : 0;
  }

  fail(ip: string, now = Date.now()): void {
    const e = this.entry(ip, now);
    if (e) e.count++;
    else this.entries.set(ip, { first: now, count: 1 });
    if (this.entries.size > 10_000) {
      for (const [k, v] of this.entries) if (now - v.first >= WINDOW_MS) this.entries.delete(k);
    }
  }

  succeed(ip: string): void {
    this.entries.delete(ip);
  }
}

export const loginLimiter = new LoginLimiter();

/** Client IP: Vercel sets x-forwarded-for (first entry = client) and x-real-ip. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return fwd || req.headers.get('x-real-ip')?.trim() || 'unknown';
}
