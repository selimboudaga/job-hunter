import { getStore } from '@/lib/server/google';
import { guarded } from '@/lib/server/guard';
import { json } from '@/lib/server/http';
import { listSpontaneous, parseView } from '@/lib/server/spontaneous';

/** GET /api/spontaneous?status=approval|queued|sent|skipped -> { items: SpontaneousItem[] } */
export async function GET(req: Request): Promise<Response> {
  return guarded(async () => {
    const view = parseView(new URL(req.url).searchParams.get('status'));
    return json({ items: await listSpontaneous(getStore(), view) });
  });
}
