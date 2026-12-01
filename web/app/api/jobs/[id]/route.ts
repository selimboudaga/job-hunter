import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { HttpError, json, readJson } from '@/lib/server/http';
import { getJobDetail, parsePatch, patchJob } from '@/lib/server/jobs';

type Ctx = { params: Promise<{ id: string }> };

const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

async function jobId(ctx: Ctx): Promise<string> {
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) throw new HttpError(404, 'Job not found.');
  return id;
}

/** GET /api/jobs/:id -> JobDetail | 404 */
export async function GET(req: Request, ctx: Ctx): Promise<Response> {
  return guarded(req, async () => json(await getJobDetail(getStore(), await jobId(ctx))));
}

/** PATCH /api/jobs/:id JobPatch -> JobDetail | 400 | 404 | 409 */
export async function PATCH(req: Request, ctx: Ctx): Promise<Response> {
  return guarded(req, async () => {
    const id = await jobId(ctx);
    const patch = parsePatch(await readJson(req));
    return json(await patchJob(getStore(), id, patch));
  });
}
