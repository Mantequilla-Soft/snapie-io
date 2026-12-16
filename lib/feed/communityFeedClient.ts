import type { ExtendedComment } from '@/hooks/useComments';
import type { PublicSnapPage, SnapFeedCursor } from '@/lib/hive/publicSnapPage';
import {
  getFeedCache,
  isFeedCacheFresh,
  isFeedLoading,
  loadOnce,
  setFeedCache,
} from '@/lib/feed/feedCache';

/** Route that runs the public For You walk on the server. */
export const COMMUNITY_FEED_ENDPOINT = '/api/feed/community';
/** One key: the public page does not depend on who is looking. */
export const COMMUNITY_FEED_KEY = COMMUNITY_FEED_ENDPOINT;

function pageUrl(cursor: SnapFeedCursor | null, fresh = false): string {
  // `fresh` is its own URL, so no CDN copy of the plain first page answers it.
  if (!cursor) return fresh ? `${COMMUNITY_FEED_ENDPOINT}?fresh=1` : COMMUNITY_FEED_ENDPOINT;
  const params = new URLSearchParams({ permlink: cursor.permlink, date: cursor.date });
  return `${COMMUNITY_FEED_ENDPOINT}?${params.toString()}`;
}

async function requestPage(cursor: SnapFeedCursor | null, fresh = false): Promise<PublicSnapPage> {
  const url = pageUrl(cursor, fresh);
  const res = await (fresh ? fetch(url, { cache: 'no-store' }) : fetch(url));
  if (!res.ok) throw new Error(`community feed ${res.status}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.comments)) throw new Error('community feed: bad payload');
  return data as PublicSnapPage;
}

// Order in which first-page requests started. Only a request newer than the
// last one that wrote may write: a slow ordinary request that ends after a
// forced refresh must not put its older page back, stamped fresh.
let firstPageStarted = 0;
let firstPageWritten = 0;

/**
 * One page from the server. The first page is shared with any prefetch in
 * flight, and a first page under FEED_FRESH_MS old is reused. `force` skips
 * that reuse (an explicit refresh) and asks the route for a page newer than
 * its own and the CDN's caches.
 */
export function fetchCommunityPage(cursor: SnapFeedCursor | null, options: { force?: boolean } = {}): Promise<PublicSnapPage> {
  if (cursor) return requestPage(cursor);
  const cached = getFeedCache<ExtendedComment>(COMMUNITY_FEED_KEY);
  if (!options.force && cached && isFeedCacheFresh(cached)) {
    return Promise.resolve({ comments: cached.items, hasMore: cached.hasMore, cursor: cached.cursor });
  }
  const fresh = Boolean(options.force);
  return loadOnce(fresh ? `${COMMUNITY_FEED_KEY}#fresh` : COMMUNITY_FEED_KEY, async () => {
    const order = ++firstPageStarted;
    const page = await requestPage(null, fresh);
    if (order < firstPageWritten) return page;
    firstPageWritten = order;
    setFeedCache<ExtendedComment>(COMMUNITY_FEED_KEY, {
      items: page.comments,
      hasMore: page.hasMore,
      offset: 0,
      cursor: page.cursor,
      fetchedAt: Date.now(),
    });
    return page;
  });
}

/** Warm the guest For You tab before the click. Silent on failure. */
export function prefetchCommunityFeed(): Promise<void> {
  if (isFeedLoading(COMMUNITY_FEED_KEY) || isFeedCacheFresh(getFeedCache(COMMUNITY_FEED_KEY))) {
    return Promise.resolve();
  }
  return fetchCommunityPage(null).then(() => undefined, () => undefined);
}
