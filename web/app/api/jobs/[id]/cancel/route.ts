import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { HttpError, json } from '@/lib/server/http';
import { cancelJob } from '@/lib/server/jobs';

/** POST /api/jobs/:id/cancel -> JobDetail (job Queued + application Pending only, else 409) */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  return guarded(req, async () => {
    const { id } = await ctx.params;
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new HttpError(404, 'Job not found.');
    return json(await cancelJob(getStore(), id));
  });
}
