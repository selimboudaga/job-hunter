import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { connection } from 'next/server';
import { errorResponse, requireSession } from './http';

/**
 * Runs an authenticated route handler and turns every error into { error } JSON.
 * cacheComponents: `connection()` marks the handler request-time only (never prerendered at build, never cached),
 * and Next's internal control-flow errors are rethrown instead of being turned into a 500.
 */
export async function guarded(req: Request, fn: () => Promise<Response>): Promise<Response> {
  await connection();
  try {
    await requireSession(req);
    return await fn();
  } catch (err) {
    unstable_rethrow(err);
    return errorResponse(err);
  }
}
