import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { publishDueScheduledPosts } from '@/lib/scheduledPosts/service';

export const dynamic = 'force-dynamic';

/** Called by the server's cron every minute:
 *  curl -fsS -X POST -H "Authorization: Bearer $SCHEDULER_CRON_SECRET" http://127.0.0.1:<port>/api/scheduled-posts/run */
function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.SCHEDULER_CRON_SECRET?.trim();
  if (!secret) return false;
  const given = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const summary = await publishDueScheduledPosts();
    return NextResponse.json(summary);
  } catch (err) {
    console.error('[scheduled-posts/run]', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'run_failed' }, { status: 500 });
  }
}
