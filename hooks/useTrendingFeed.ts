'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExtendedComment } from './useComments';
import type { ContentFilter } from '@snapie/content-filter';
import { getPost } from '@/lib/hive/client-functions';
import { usePersonalMuteFilter } from '@/hooks/usePersonalMuteFilter';
import { filterMutedAuthors } from '@/lib/hive/filterMutedAuthors';
import { discoveryFeedKey, fetchDiscoveryPage } from '@/lib/feed/discoveryFeedClient';
import { getFeedCache, isFeedCacheFresh, mergeFreshFirstPage, setFeedCache } from '@/lib/feed/feedCache';

/** Pages a "load more" may read past when all they hold is already on screen. */
const MAX_ALREADY_SEEN_PAGES = 5;

const NO_FILTER: ContentFilter = () => false;

interface UseTrendingFeedProps {
    enabled: boolean;
    /** Points this hook at a different candidate-pool route sharing the same
     *  {items, hasMore} contract — e.g. the cold-start "For You" pool instead
     *  of the Trending pool. Defaults to the original Trending endpoint so
     *  every existing call site is unaffected. */
    endpoint?: string;
    /** Extra query-string fragment appended to every request (e.g.
     *  "tags=travel,gaming&username=meno") — needed by the warm "For You"
     *  pool, which the plain limit/offset contract below doesn't cover.
     *  Caller must memoize this so its identity is stable across renders
     *  unless the actual params change — same requirement as `endpoint`,
     *  since it flows into the fetch-effect's dependency list. */
    extraQuery?: string;
    /** The viewer's content filter (muted tags/apps, presets). It's personal,
     *  so it can never be baked into the shared server-cached pool; applied
     *  client-side here. Pass a stable reference (useContentFilter().filter). */
    filter?: ContentFilter;
    /** Logged-in viewer — personal mutes are applied client-side on top of
     *  the shared pool (which only excludes community mutes). */
    username?: string;
}

const DEFAULT_ENDPOINT = '/api/discovery/snap-candidates';

/**
 * Paginated view of the same discovery candidate pool used to interleave
 * trending snaps into the normal feed — this just presents the ranked pool
 * directly as its own scrollable list, in the same InfiniteScrollData shape
 * useSnaps/useBlendedFeed already produce, so it drops straight into
 * SnapList with no new rendering path.
 *
 * Generation-counter pattern (not a boolean "isFetching" ref left set across
 * effect instances) — matches useSnaps.ts's own approach, and specifically
 * avoids the bug fixed in useDiscoveryCandidates, where a ref surviving
 * React StrictMode's dev-only double-mount blocked the surviving instance
 * from ever fetching while the orphaned instance's result got discarded.
 */
export function useTrendingFeed({ enabled, endpoint = DEFAULT_ENDPOINT, extraQuery, filter = NO_FILTER, username }: UseTrendingFeedProps) {
    const [rawComments, setRawComments] = useState<ExtendedComment[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [hasMore, setHasMore] = useState(true);
    const [hasFetchedOnce, setHasFetchedOnce] = useState(false);
    const { mutedSet } = usePersonalMuteFilter(username);

    // A memo, not a fetch dependency — muting a tag or account re-filters the
    // already-fetched pages instantly instead of waiting for the next fetch.
    const comments = useMemo(
        () => filterMutedAuthors(rawComments.filter(item => !filter(item)), mutedSet),
        [rawComments, filter, mutedSet],
    );

    const offsetRef = useRef(0);
    const isFetchingRef = useRef(false);
    const generationRef = useRef(0);
    const seenPermlinksRef = useRef<Set<string>>(new Set());
    // Mirror of what is on screen, so a quiet refresh can merge into it and
    // the cache can be written without waiting for a render.
    const itemsRef = useRef<ExtendedComment[]>([]);
    const hasMoreRef = useRef(true);
    // A "load more" that came in while a quiet refresh held the lock. Run
    // once the refresh is done instead of being dropped.
    const loadMoreQueuedRef = useRef(false);
    const refreshingRef = useRef(false);
    const cacheKey = discoveryFeedKey(endpoint, extraQuery);
    const cacheKeyRef = useRef(cacheKey);
    cacheKeyRef.current = cacheKey;

    const commit = useCallback((items: ExtendedComment[], more: boolean, key: string, fetchedAt?: number) => {
        itemsRef.current = items;
        hasMoreRef.current = more;
        setRawComments(items);
        setHasMore(more);
        setFeedCache(key, {
            items,
            hasMore: more,
            offset: offsetRef.current,
            cursor: null,
            fetchedAt: fetchedAt ?? getFeedCache(key)?.fetchedAt ?? Date.now(),
        });
    }, []);

    const fetchPage = useCallback(async (myGeneration: number, reset: boolean) => {
        if (isFetchingRef.current) return;
        isFetchingRef.current = true;
        setIsLoading(true);
        let offset = reset ? 0 : offsetRef.current;
        try {
            let data = await fetchDiscoveryPage(endpoint, extraQuery, offset);
            if (generationRef.current !== myGeneration) return; // superseded by a newer generation
            let fresh = data.items.filter(item => !seenPermlinksRef.current.has(item.permlink));
            // After a refresh restarts paging, the next pages can hold only
            // posts already on screen. Read on, a few pages at most, so the
            // list still grows and the scroll trigger is not left waiting.
            for (let skipped = 0; !reset && fresh.length === 0 && data.hasMore && data.items.length > 0 && skipped < MAX_ALREADY_SEEN_PAGES; skipped++) {
                offset += data.items.length;
                data = await fetchDiscoveryPage(endpoint, extraQuery, offset);
                if (generationRef.current !== myGeneration) return;
                fresh = data.items.filter(item => !seenPermlinksRef.current.has(item.permlink));
            }
            fresh.forEach(item => seenPermlinksRef.current.add(item.permlink));
            offsetRef.current = offset + data.items.length;
            commit(reset ? fresh : [...itemsRef.current, ...fresh], data.hasMore, cacheKey, reset ? Date.now() : undefined);
        } catch {
            if (generationRef.current === myGeneration) setHasMore(false);
        } finally {
            isFetchingRef.current = false;
            if (generationRef.current === myGeneration) {
                setIsLoading(false);
                setHasFetchedOnce(true);
            }
        }
    }, [endpoint, extraQuery, cacheKey, commit]);

    // Posts the tab already holds stay on screen while this runs. The new
    // first page goes on top; a failure leaves what is there.
    const refreshQuietly = useCallback(async (myGeneration: number) => {
        isFetchingRef.current = true;
        refreshingRef.current = true;
        loadMoreQueuedRef.current = false;
        try {
            const data = await fetchDiscoveryPage(endpoint, extraQuery, 0);
            if (generationRef.current !== myGeneration) return;
            const { items: merged, replaced } = mergeFreshFirstPage(itemsRef.current, data.items);
            if (replaced) {
                // The new page does not meet the old list: drop the old list.
                seenPermlinksRef.current = new Set(merged.map(item => item.permlink));
            } else {
                merged.forEach(item => seenPermlinksRef.current.add(item.permlink));
            }
            // Either way paging restarts from the new first page: the pool may
            // have been rebuilt in a new order, so the old offset can point
            // past posts not seen yet. Posts already on screen are skipped.
            offsetRef.current = data.items.length;
            commit(merged, data.hasMore, cacheKey, Date.now());
        } catch {
            // Keep the cached posts.
        } finally {
            if (generationRef.current === myGeneration) {
                isFetchingRef.current = false;
                refreshingRef.current = false;
                if (loadMoreQueuedRef.current) {
                    loadMoreQueuedRef.current = false;
                    if (hasMoreRef.current) fetchPage(myGeneration, false);
                }
            }
        }
    }, [endpoint, extraQuery, cacheKey, commit, fetchPage]);

    useEffect(() => {
        const myGeneration = ++generationRef.current;
        isFetchingRef.current = false; // fresh generation always starts clean
        refreshingRef.current = false;
        loadMoreQueuedRef.current = false;

        // An inactive tab keeps its posts. Coming back shows them at once.
        if (!enabled) {
            setIsLoading(false);
            return;
        }

        const cached = getFeedCache<ExtendedComment>(cacheKey);
        if (cached && cached.items.length > 0) {
            seenPermlinksRef.current = new Set(cached.items.map(item => item.permlink));
            offsetRef.current = cached.offset;
            itemsRef.current = cached.items;
            hasMoreRef.current = cached.hasMore;
            setRawComments(cached.items);
            setHasMore(cached.hasMore);
            setHasFetchedOnce(true);
            setIsLoading(false);
            if (!isFeedCacheFresh(cached)) refreshQuietly(myGeneration);
            return;
        }

        offsetRef.current = 0;
        seenPermlinksRef.current.clear();
        itemsRef.current = [];
        hasMoreRef.current = true;
        setRawComments([]);
        setHasMore(true);
        setHasFetchedOnce(false);
        fetchPage(myGeneration, true);
    }, [enabled, cacheKey, fetchPage, refreshQuietly]);

    const loadNextPage = useCallback(() => {
        if (!enabled || isLoading || !hasMore) return;
        if (refreshingRef.current) {
            loadMoreQueuedRef.current = true;
            return;
        }
        fetchPage(generationRef.current, false);
    }, [enabled, isLoading, hasMore, fetchPage]);

    const refresh = useCallback(() => {
        const myGeneration = ++generationRef.current;
        isFetchingRef.current = false;
        refreshingRef.current = false;
        loadMoreQueuedRef.current = false;
        offsetRef.current = 0;
        seenPermlinksRef.current.clear();
        itemsRef.current = [];
        setRawComments([]);
        setHasMore(true);
        setHasFetchedOnce(false);
        fetchPage(myGeneration, true);
    }, [fetchPage]);

    // Same helper as useSnaps.ts/useBlendedFeed.ts/useProfileSnaps.ts, same
    // reason: a candidate handed back by the discovery pool is never
    // refetched once it's in `rawComments`, so its vote/payout data goes
    // stale the moment anyone votes on it after the fact. Updates
    // `rawComments` (the source of truth `comments` is derived from above),
    // so the mute-tag filter re-runs on the fresh data automatically.
    const refreshComment = useCallback(async (author: string, permlink: string) => {
        try {
            const fresh = await getPost(author, permlink);
            setRawComments(prev => {
                const next = prev.map(c =>
                    c.author === author && c.permlink === permlink
                        ? {
                            ...c,
                            active_votes: fresh.active_votes,
                            pending_payout_value: fresh.pending_payout_value,
                            total_payout_value: fresh.total_payout_value,
                            curator_payout_value: fresh.curator_payout_value,
                            net_rshares: fresh.net_rshares,
                        }
                        : c
                );
                itemsRef.current = next;
                return next;
            });
            // The restore cache too, or a return to this tab inside the fresh
            // window would bring the old votes and payout back.
            const key = cacheKeyRef.current;
            const entry = getFeedCache<ExtendedComment>(key);
            if (entry?.items.some(c => c.author === author && c.permlink === permlink)) {
                setFeedCache(key, {
                    ...entry,
                    items: entry.items.map(c =>
                        c.author === author && c.permlink === permlink
                            ? {
                                ...c,
                                active_votes: fresh.active_votes,
                                pending_payout_value: fresh.pending_payout_value,
                                total_payout_value: fresh.total_payout_value,
                                curator_payout_value: fresh.curator_payout_value,
                                net_rshares: fresh.net_rshares,
                            }
                            : c
                    ),
                });
            }
        } catch {
            // Leave the optimistic value in place on failure.
        }
    }, []);

    return { comments, loadNextPage, isLoading, hasMore, hasFetchedOnce, refresh, refreshComment };
}
