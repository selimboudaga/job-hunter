import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { HttpError, json, readJson } from '@/lib/server/http';
import { setDryRun } from '@/lib/server/jobs';

/** PATCH /api/config { dryRun: boolean } -> Stats */
export async function PATCH(req: Request): Promise<Response> {
  return guarded(req, async () => {
    const body = await readJson(req);
    if (typeof body.dryRun !== 'boolean') throw new HttpError(400, 'dryRun must be a boolean.');
    return json(await setDryRun(getStore(), body.dryRun));
  });
}
