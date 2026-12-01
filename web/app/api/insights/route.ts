import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { json } from '@/lib/server/http';
import { getInsights } from '@/lib/server/insights';

/** GET /api/insights -> Insights */
export async function GET(): Promise<Response> {
  return guarded(async () => json(await getInsights(getStore())));
}
