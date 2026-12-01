import { SheetError } from './sheetCore';
import { SESSION_COOKIE, verifySessionToken } from './session';

/** An error whose message is safe to return to the client. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' };

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function jsonError(status: number, error: string): Response {
  return json({ error }, status);
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return jsonError(err.status, err.message);
  if (err instanceof SheetError) return jsonError(500, err.message);
  console.error('API error:', err instanceof Error ? err.message : err);
  return jsonError(500, 'Internal server error.');
}

function cookieValue(req: Request, name: string): string | undefined {
  const header = req.headers.get('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/** Defence in depth: the proxy already checks the session, every handler checks it again. */
export async function requireSession(req: Request): Promise<void> {
  if (!(await verifySessionToken(cookieValue(req, SESSION_COOKIE)))) throw new HttpError(401, 'Not signed in.');
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, 'Body must be JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Body must be a JSON object.');
  return body as Record<string, unknown>;
}
