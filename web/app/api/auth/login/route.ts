import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { errorResponse, HttpError, jsonError, readJson } from '@/lib/server/http';
import { clientIp, loginLimiter } from '@/lib/server/rateLimit';
import { appSecret, createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE_S } from '@/lib/server/session';

/** Constant-time comparison (hashing first makes both sides the same length). */
function samePasscode(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/** POST /api/auth/login { passcode } -> 204 + session cookie (30 days) | 401 | 429 */
export async function POST(req: Request): Promise<Response> {
  try {
    const expected = process.env.APP_PASSCODE ?? '';
    if (!expected || !appSecret()) throw new HttpError(500, 'Server is not configured: APP_PASSCODE / APP_SECRET missing or invalid.');

    const ip = clientIp(req);
    if (loginLimiter.isBlocked(ip)) {
      const res = jsonError(429, 'Too many wrong attempts. Try again later.');
      res.headers.set('Retry-After', String(loginLimiter.retryAfter(ip)));
      return res;
    }
    const body = await readJson(req);
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';
    if (!passcode || passcode.length > 200 || !samePasscode(passcode, expected)) {
      loginLimiter.fail(ip);
      return jsonError(401, 'Wrong passcode.');
    }
    loginLimiter.succeed(ip);

    const res = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    res.cookies.set(SESSION_COOKIE, await createSessionToken(), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_S,
    });
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
