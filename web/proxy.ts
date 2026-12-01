import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, verifySessionToken } from './lib/server/session';

/**
 * Auth guard (Next 16 "proxy", formerly middleware). Single user, signed cookie (lib/server/session.ts).
 *   /api/auth/*          public
 *   /api/*               401 JSON without a valid session (every route handler checks it again)
 *   /login, icons, files public
 *   any other page       redirect to /login?next=<path>
 */
const PUBLIC_PAGES = new Set(['/login', '/icon', '/apple-icon', '/manifest.webmanifest', '/manifest.json', '/sw.js', '/robots.txt']);

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (pathname.startsWith('/api/auth/')) return NextResponse.next();
  const ok = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return ok
      ? NextResponse.next()
      : NextResponse.json({ error: 'Not signed in.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (pathname === '/login') {
    return ok ? NextResponse.redirect(new URL('/', req.url)) : NextResponse.next();
  }
  if (ok || PUBLIC_PAGES.has(pathname)) return NextResponse.next();

  const login = new URL('/login', req.url);
  if (pathname !== '/') login.searchParams.set('next', pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: [
    '/api/:path*',
    // pages: everything except Next internals and files with an extension (public/ assets, favicon, manifest, sw.js)
    '/((?!_next/static|_next/image|.*\\.[A-Za-z0-9]+$).*)',
  ],
};
