import { NextRequest, NextResponse } from 'next/server';
import { getFreshPublicCommunityPage, getPublicCommunityPage } from '@/lib/hive/publicCommunityFeed';

export const dynamic = 'force-dynamic';

const PERMLINK = /^[a-z0-9][a-z0-9._-]{0,255}$/;
const HIVE_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/;

/**
 * Public "For You" page: community-tagged snaps with community mutes applied,
 * identical for every visitor, so a CDN may keep it briefly. Personal mutes
 * and muted tags are applied by the browser.
 */
export async function GET(request: NextRequest) {
  const permlink = request.nextUrl.searchParams.get('permlink') ?? '';
  const date = request.nextUrl.searchParams.get('date') ?? '';
  // `fresh=1`: an explicit refresh of the first page, past the caches.
  const fresh = request.nextUrl.searchParams.get('fresh') === '1';
  if ((permlink || date) && !(PERMLINK.test(permlink) && HIVE_DATE.test(date))) {
    return NextResponse.json({ error: 'bad cursor' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    if (fresh && !permlink) {
      const page = await getFreshPublicCommunityPage();
      return NextResponse.json(page, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }
    const page = await getPublicCommunityPage(permlink ? { permlink, date } : null);
    return NextResponse.json(page, {
      status: 200,
      headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60' },
    });
  } catch {
    // Never cache a failure. The browser falls back to its own walk.
    return NextResponse.json({ error: 'feed unavailable' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
