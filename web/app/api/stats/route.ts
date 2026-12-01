import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { json } from '@/lib/server/http';
import { getStats } from '@/lib/server/jobs';

/** GET /api/stats -> Stats */
export async function GET(): Promise<Response> {
  return guarded(async () => json(await getStats(getStore())));
}
