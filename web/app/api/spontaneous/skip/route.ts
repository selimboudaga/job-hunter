import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { json, readJson } from '@/lib/server/http';
import { parseIds, skipSpontaneous } from '@/lib/server/spontaneous';

/** POST /api/spontaneous/skip { ids } -> { skipped } (only drafts still waiting for approval change) */
export async function POST(req: Request): Promise<Response> {
  return guarded(async () => {
    const ids = parseIds(await readJson(req));
    return json({ skipped: await skipSpontaneous(getStore(), ids) });
  });
}
