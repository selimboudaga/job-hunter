/**
 * Signed session cookie (single user). Token = base64url(JSON {exp}) "." base64url(HMAC-SHA256(payload, APP_SECRET)).
 * Web Crypto only, so it runs in the proxy and in route handlers (Node or Edge).
 */
export const SESSION_COOKIE = 'jh_session';
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
const MIN_SECRET_LENGTH = 32;

const enc = new TextEncoder();

function toB64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** APP_SECRET, or null when missing / too short (then nobody can sign in: fail closed). */
export function appSecret(): string | null {
  const s = process.env.APP_SECRET ?? '';
  return s.length >= MIN_SECRET_LENGTH ? s : null;
}

const keys = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keys.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keys.set(secret, k);
  }
  return k;
}

export async function createSessionToken(nowMs = Date.now(), secret = appSecret()): Promise<string> {
  if (!secret) throw new Error('APP_SECRET is missing or shorter than 32 characters');
  const payload = toB64url(enc.encode(JSON.stringify({ exp: Math.floor(nowMs / 1000) + SESSION_MAX_AGE_S })));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(payload)));
  return `${payload}.${toB64url(sig)}`;
}

/** True if the token is signed with APP_SECRET (constant-time HMAC verify) and not expired. */
export async function verifySessionToken(token: string | undefined, nowMs = Date.now(), secret = appSecret()): Promise<boolean> {
  if (!secret || !token || token.length > 512) return false;
  const [payload, sigText, extra] = token.split('.');
  if (!payload || !sigText || extra !== undefined) return false;
  const sig = fromB64url(sigText);
  if (!sig) return false;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(payload));
  if (!ok) return false;
  const bytes = fromB64url(payload);
  if (!bytes) return false;
  try {
    const { exp } = JSON.parse(new TextDecoder().decode(bytes)) as { exp?: unknown };
    return typeof exp === 'number' && exp * 1000 > nowMs;
  } catch {
    return false;
  }
}
