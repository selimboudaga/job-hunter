import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { json } from '@/lib/server/http';
import { listJobs, parseListParams } from '@/lib/server/jobs';

/** GET /api/jobs?view=review|queued|applied|archive|explore&q=&minScore=&limit= -> { jobs: JobCard[] } */
export async function GET(req: Request): Promise<Response> {
  return guarded(req, async () => {
    const params = parseListParams(new URL(req.url).searchParams);
    return json({ jobs: await listJobs(getStore(), params) });
  });
}
