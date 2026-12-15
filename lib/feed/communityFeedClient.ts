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

function pageUrl(cursor: SnapFeedCursor | null): string {
  if (!cursor) return COMMUNITY_FEED_ENDPOINT;
  const params = new URLSearchParams({ permlink: cursor.permlink, date: cursor.date });
  return `${COMMUNITY_FEED_ENDPOINT}?${params.toString()}`;
}

async function requestPage(cursor: SnapFeedCursor | null): Promise<PublicSnapPage> {
  const res = await fetch(pageUrl(cursor));
  if (!res.ok) throw new Error(`community feed ${res.status}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.comments)) throw new Error('community feed: bad payload');
  return data as PublicSnapPage;
}

/**
 * One page from the server. The first page is shared with any prefetch in
 * flight, and a first page under FEED_FRESH_MS old is reused. `force` skips
 * that reuse (an explicit refresh).
 */
export function fetchCommunityPage(cursor: SnapFeedCursor | null, options: { force?: boolean } = {}): Promise<PublicSnapPage> {
  if (cursor) return requestPage(cursor);
  const cached = getFeedCache<ExtendedComment>(COMMUNITY_FEED_KEY);
  if (!options.force && cached && isFeedCacheFresh(cached)) {
    return Promise.resolve({ comments: cached.items, hasMore: cached.hasMore, cursor: cached.cursor });
  }
  return loadOnce(COMMUNITY_FEED_KEY, async () => {
    const page = await requestPage(null);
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
