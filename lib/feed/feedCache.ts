/**
 * Small in-memory cache for home-feed tabs, kept in the browser tab only.
 *
 * A tab the visitor already opened shows its previous posts at once and
 * refreshes them quietly. A tab they have not opened yet can be warmed here
 * before the click (see `prefetch` in discoveryFeedClient / communityFeedClient).
 * Nothing is persisted: a reload starts empty, and a different account or tag
 * set is a different key, so one visitor's list is never shown to another.
 */
export interface FeedCursor {
  permlink: string;
  date: string;
}

export interface FeedCacheEntry<T> {
  items: T[];
  hasMore: boolean;
  /** Next `offset` for the pool routes. Unused by the container walk. */
  offset: number;
  /** Where the container walk resumes. Unused by the pool routes. */
  cursor: FeedCursor | null;
  fetchedAt: number;
}

/** A page this young is shown as is. Older pages are shown and refreshed. */
export const FEED_FRESH_MS = 15_000;
/** Enough for every tab, a few tag sets, and a log-in/out in one visit. */
const MAX_ENTRIES = 16;

const entries = new Map<string, FeedCacheEntry<any>>();
const inflight = new Map<string, Promise<unknown>>();

export function getFeedCache<T>(key: string): FeedCacheEntry<T> | undefined {
  return entries.get(key) as FeedCacheEntry<T> | undefined;
}

export function setFeedCache<T>(key: string, entry: FeedCacheEntry<T>): void {
  // Re-insert so the oldest key is the one dropped.
  entries.delete(key);
  entries.set(key, entry);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

export function isFeedCacheFresh(entry: FeedCacheEntry<unknown> | undefined, now = Date.now()): boolean {
  return Boolean(entry) && now - entry!.fetchedAt < FEED_FRESH_MS;
}

/** One request per key at a time. A click that lands while a prefetch is
 *  still running waits for that request instead of starting a second one. */
export function loadOnce<T>(key: string, load: () => Promise<T>): Promise<T> {
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const task = load().finally(() => {
    if (inflight.get(key) === task) inflight.delete(key);
  });
  inflight.set(key, task);
  return task;
}

export function isFeedLoading(key: string): boolean {
  return inflight.has(key);
}

/**
 * A freshly fetched first page goes on top of what the visitor already has.
 * Posts they scrolled to stay, so the list does not shrink and jump.
 *
 * Only when the two meet. If no post of the fresh page is in the old list,
 * whatever sits between them is unknown, and putting one on top of the other
 * would hide those posts for good (paging resumes after the old list). The
 * fresh page then replaces the list: `replaced` tells the caller to restart
 * its paging from that page. An empty fresh page changes nothing.
 */
export function mergeFreshFirstPage<T extends { author: string; permlink: string }>(
  previous: T[],
  fresh: T[],
): { items: T[]; replaced: boolean } {
  if (previous.length === 0) return { items: fresh, replaced: true };
  if (fresh.length === 0) return { items: previous, replaced: false };
  const freshKeys = new Set(fresh.map(postKey));
  if (!previous.some((item) => freshKeys.has(postKey(item)))) return { items: fresh, replaced: true };
  return { items: [...fresh, ...previous.filter((item) => !freshKeys.has(postKey(item)))], replaced: false };
}

/** A post's identity. A permlink is unique per author only. */
export function postKey(item: { author: string; permlink: string }): string {
  return `${item.author}/${item.permlink}`;
}

/** Tests only. */
export function resetFeedCacheForTests(): void {
  entries.clear();
  inflight.clear();
}
