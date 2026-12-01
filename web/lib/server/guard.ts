import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { connection } from 'next/server';
import { errorResponse } from './http';

/**
 * Runs a route handler and turns every error into { error } JSON. No auth (Selim's choice 2026-12-01).
 * cacheComponents: `connection()` marks the handler request-time only (never prerendered at build, never cached),
 * and Next's internal control-flow errors are rethrown instead of being turned into a 500.
 */
export async function guarded(fn: () => Promise<Response>): Promise<Response> {
  await connection();
  try {
    return await fn();
  } catch (err) {
    unstable_rethrow(err);
    return errorResponse(err);
  }
}
