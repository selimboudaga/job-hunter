import { NextResponse } from 'next/server';
import { SESSION_COOKIE } from '@/lib/server/session';

/** POST /api/auth/logout -> 204, session cookie removed. */
export async function POST(): Promise<Response> {
  const res = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
