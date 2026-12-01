import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { json } from '@/lib/server/http';
import { getStats } from '@/lib/server/jobs';

/** GET /api/stats -> Stats */
export async function GET(req: Request): Promise<Response> {
  return guarded(req, async () => json(await getStats(getStore())));
}
