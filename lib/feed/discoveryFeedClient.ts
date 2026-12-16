import type { ExtendedComment } from '@/hooks/useComments';
import {
  getFeedCache,
  isFeedCacheFresh,
  isFeedLoading,
  loadOnce,
  mergeFreshFirstPage,
  setFeedCache,
} from '@/lib/feed/feedCache';

/** Same page size the Trending and For You tabs have always asked for. */
export const DISCOVERY_PAGE_SIZE = 10;

export interface DiscoveryPage {
  items: ExtendedComment[];
  hasMore: boolean;
}

/** One tab's cache key: the route plus the tags and username in its query. */
export function discoveryFeedKey(endpoint: string, extraQuery?: string): string {
  return `${endpoint}?${extraQuery ?? ''}`;
}

export function discoveryPageUrl(endpoint: string, extraQuery: string | undefined, offset: number): string {
  return `${endpoint}?limit=${DISCOVERY_PAGE_SIZE}&offset=${offset}${extraQuery ? `&${extraQuery}` : ''}`;
}

async function requestPage(url: string): Promise<DiscoveryPage> {
  const res = await fetch(url, { cache: 'no-store' });
  // An error must reach the caller's catch: read as an empty page, it would
  // be cached and stamped fresh over the posts the tab already has.
  if (!res.ok) throw new Error(`discovery feed ${res.status}`);
  const data = await res.json();
  return {
    items: Array.isArray(data.items) ? data.items : [],
    hasMore: Boolean(data.hasMore),
  };
}

/** A page of the pool. The first page is shared with any prefetch in flight. */
export function fetchDiscoveryPage(endpoint: string, extraQuery: string | undefined, offset: number): Promise<DiscoveryPage> {
  const url = discoveryPageUrl(endpoint, extraQuery, offset);
  if (offset !== 0) return requestPage(url);
  return loadOnce(discoveryFeedKey(endpoint, extraQuery), () => requestPage(url));
}

/**
 * Warm one tab before the click. Does nothing when the tab already has a
 * fresh page or a request is running. A failure is silent: the tab fetches
 * for itself when opened.
 */
export function prefetchDiscoveryFeed(endpoint: string, extraQuery?: string): Promise<void> {
  const key = discoveryFeedKey(endpoint, extraQuery);
  if (isFeedLoading(key) || isFeedCacheFresh(getFeedCache(key))) return Promise.resolve();
  return fetchDiscoveryPage(endpoint, extraQuery, 0).then(
    (page) => {
      const previous = getFeedCache<ExtendedComment>(key);
      // The pool is rebuilt every few minutes, so an old offset can point
      // past posts the new order moved behind it. Paging restarts from the
      // new first page; posts already on screen are skipped by the tab.
      const { items } = mergeFreshFirstPage(previous?.items ?? [], page.items);
      setFeedCache(key, {
        items,
        hasMore: page.hasMore,
        offset: page.items.length,
        cursor: null,
        fetchedAt: Date.now(),
      });
    },
    () => undefined,
  );
}
