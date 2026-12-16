import HiveClient from '@/lib/hive/hiveclient';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { ExtendedComment } from './useComments';
import { getFollowing, getPost } from '@/lib/hive/client-functions';
import { mutedAccountsManager } from '@/lib/hive/muted-accounts';
import { contentFilterStore } from '@/lib/contentFilter/store';
import { useContentFilter } from '@/hooks/useContentFilter';
import { usePersonalMuteFilter } from '@/hooks/usePersonalMuteFilter';
import { filterMutedAuthors } from '@/lib/hive/filterMutedAuthors';
import { usePatronStatus } from './usePatronStatus';
import type { PublicSnapPage } from '@/lib/hive/publicSnapPage';
import { fetchCommunityPage } from '@/lib/feed/communityFeedClient';
import { COMMUNITY_FEED_KEY } from '@/lib/feed/communityFeedClient';
import { FEED_FRESH_MS, getFeedCache, postKey } from '@/lib/feed/feedCache';

interface lastContainerInfo {
  permlink: string;
  date: string;
}

// 'trending' is handled entirely outside this hook (see useTrendingFeed) —
// it's a distinct data source (the discovery candidate pool), not a filter
// over the normal snap-container walk. Included here only so callers can
// share one SnapFilterType across the tab bar and skip this hook cleanly.
export type SnapFilterType = 'community' | 'all' | 'following' | 'patrons' | 'trending';

interface UseSnapsProps {
  filterType?: SnapFilterType;
  username?: string; // Required when filterType is 'following'
  /** When true, this hook does no fetching at all — used when a caller has
   *  another data source covering the current filter (e.g. the blended feed
   *  standing in for 'all') and doesn't want useSnaps duplicating the RPC walk. */
  skip?: boolean;
  /** Server-rendered first page of the public Latest feed. Seeded only for
   *  that filter; a logged-in username or muted tags still refetch. */
  initialPage?: PublicSnapPage | null;
}

/** What one tab had on screen when the visitor left it. */
interface FeedSnapshot {
  comments: ExtendedComment[];
  hasMore: boolean;
  cursor: lastContainerInfo | null;
  permlinks: Set<string>;
  at: number;
}

/** Tabs kept per mounted feed: For You, Latest, Following, Patrons, plus a log-in or two. */
const MAX_SNAPSHOTS = 8;

export const useSnaps = ({ filterType = 'community', username, skip = false, initialPage = null }: UseSnapsProps = {}) => {
  // A stable, value-compared key (not the array reference) for the reset
  // effect below — same pattern as the blog feed's interestTagsKey, so
  // muting a tag in Settings refetches this feed immediately rather than
  // waiting for a manual refresh.
  const { key: mutedTagsKey } = useContentFilter();
  const { mutedSet: personalMutedSet } = usePersonalMuteFilter(username);
  // Public Latest page from the server. The first client render must use it
  // (hydration matches the HTML) and must not immediately refetch it. A
  // later username or mute change still goes through the reset below.
  const hasSeed = Boolean(initialPage && initialPage.comments.length > 0 && !skip && filterType === 'all');
  // Set only when we leave that server page (login, mutes, another tab).
  // Staying false through a Strict Mode double-invoke is what keeps the
  // first paint from refetching; pagination checks currentPage instead.
  const leftSeedRef = useRef(false);
  // A null seed cursor means the server only shipped a prefix of the newest
  // container. Resume from the head; permlink dedup drops the snaps already shown.
  const lastContainerRef = useRef<lastContainerInfo | null>(hasSeed ? initialPage!.cursor : null);
  const fetchedPermlinksRef = useRef<Set<string>>(new Set());
  const followingListRef = useRef<string[]>([]);
  const isFetchingRef = useRef(false);
  const isThrottledRef = useRef(false);
  // Bumped only when a fetch actually acquires isFetchingRef and starts real
  // work — NOT every time the "fetch posts" effect merely re-runs. The reset
  // effect below always bumps fetchTrigger on every mount/filter-switch as
  // part of its own setup, which means the fetch effect routinely gets a
  // harmless extra instance that immediately bails because the lock is still
  // held by the real attempt. Tracking generations (instead of a per-instance
  // "was I superseded at all" flag) means that harmless bail can't falsely
  // mark the real attempt as cancelled — only an instance that itself reaches
  // past the lock and claims a newer generation can do that.
  const fetchGenerationRef = useRef(0);
  // Authors muted after getMoreSnaps captured its muted-list snapshot.
  // The walk filters with that snapshot, then appends when it finishes, so
  // without this set a mute mid-scan reappears in the page it commits.
  const mutedDuringFetchRef = useRef<Set<string>>(new Set());

  const [currentPage, setCurrentPage] = useState(1);
  const [comments, setComments] = useState<ExtendedComment[]>(hasSeed ? initialPage!.comments : []);
  const [isLoading, setIsLoading] = useState(false);
  const [hasMore, setHasMore] = useState(hasSeed ? initialPage!.hasMore : true);
  const [hasFetchedOnce, setHasFetchedOnce] = useState(hasSeed);
  const [followingListLoaded, setFollowingListLoaded] = useState(false);
  const [fetchTrigger, setFetchTrigger] = useState(0);

  // Each tab keeps its posts. Leaving a tab saves what it showed; coming
  // back shows that list at once and refreshes the top of it in the
  // background (see the reset effect and `pendingRefreshRef`).
  const feedKey = `${filterType}|${username ?? ''}|${mutedTagsKey}`;
  const stateKeyRef = useRef(feedKey);
  const snapshotsRef = useRef<Map<string, FeedSnapshot>>(new Map());
  const lastFetchedAtRef = useRef(Date.now());
  const pendingRefreshRef = useRef(false);
  // Set by the reset effect for the rest of one commit; see the fetch effect.
  const skipFetchOnceRef = useRef(false);
  // An explicit refresh skips the short-lived first-page reuse in the community route client.
  const forceFreshRef = useRef(false);
  const liveRef = useRef({ comments, hasMore, hasFetchedOnce });
  liveRef.current = { comments, hasMore, hasFetchedOnce };

  const pageMinSize = 10;
  // Safety cap on how many snap containers a single fetch will scan looking
  // for matches. Without this, a sparse filter (few/no patrons, or following
  // very few accounts) would walk the entire snap history one container at a
  // time looking for pageMinSize matches — many sequential RPC round-trips
  // that can hang the UI and hammer the node for nothing. Capping means a
  // single fetch may come back with fewer than pageMinSize results (or zero)
  // even though more (unscanned) history exists — see hasMoreData below.
  const MAX_CONTAINERS_PER_FETCH = 30;

  // Patron accounts — no community-tag restriction on this filter, since the
  // whole point of the tab is maximizing visibility for supporters.
  const { byAccount: patronAccounts, isLoading: patronsLoading } = usePatronStatus();
  // Only the 'patrons' filter actually depends on this. For every other
  // filter this must stay a constant — otherwise the patrons fetch resolving
  // (independent network call, usually faster than the snap RPC round-trips)
  // re-runs the "fetch posts" effect below for filters that don't care about
  // it at all, cancelling a real in-flight snap fetch and discarding its
  // results with nothing left to retrigger a retry. Confirmed this actually
  // happens (the feed gets stuck on "Loading posts..." indefinitely).
  const patronsGate = filterType === 'patrons' ? patronsLoading : false;

  // Load following list once when needed
  useEffect(() => {
    const loadFollowingList = async () => {
      if (filterType === 'following' && username) {
        if (followingListRef.current.length === 0) {
          setFollowingListLoaded(false);
          try {
            const following = await getFollowing(username, '', 1000);
            followingListRef.current = following;
            setFollowingListLoaded(true);
            setFetchTrigger(prev => prev + 1); // Trigger fetch once list is loaded
          } catch (error) {
            console.error('Error loading following list:', error);
            setFollowingListLoaded(true); // Set to true even on error to prevent infinite loading
            setFetchTrigger(prev => prev + 1); // Trigger fetch anyway
          }
        } else {
          setFollowingListLoaded(true);
          setFetchTrigger(prev => prev + 1); // Trigger fetch since list already loaded
        }
      }
    };
    loadFollowingList();
  }, [filterType, username]);

  // Filter comments by the target tag
  function filterCommentsByTag(comments: ExtendedComment[], targetTag: string): ExtendedComment[] {
    return comments.filter((commentItem) => {
      try {
        if (!commentItem.json_metadata) {
          return false; // Skip if json_metadata is empty
        }
        const metadata = JSON.parse(commentItem.json_metadata);
        const tags = metadata.tags || [];
        return tags.includes(targetTag);
      } catch (error) {
        console.error('Error parsing JSON metadata for comment:', commentItem, error);
        return false; // Exclude comments with invalid JSON
      }
    });
  }

  // Filter comments by following
  function filterCommentsByFollowing(comments: ExtendedComment[]): ExtendedComment[] {
    return comments.filter((commentItem) =>
      followingListRef.current.includes(commentItem.author)
    );
  }

  // Filter comments by patron status (any tier) — deliberately ignores the
  // community tag so a patron's snap shows up here regardless of where else
  // it appears.
  function filterCommentsByPatrons(comments: ExtendedComment[]): ExtendedComment[] {
    return comments.filter((commentItem) => patronAccounts.has(commentItem.author));
  }

  // Fetch comments with a minimum size. Returns hasMoreData separately from
  // the comments found — with the scan cap below, a fetch can legitimately
  // return fewer than pageMinSize (even zero) while more unscanned history
  // still remains, so callers can't infer "no more data" from result length
  // alone anymore.
  //
  // `isCancelled` lets a caller signal "the filter/page that started this
  // fetch is no longer the one being shown" (e.g. the user switched tabs
  // mid-scan). We check it at the top of every loop iteration so a stale
  // fetch stops dispatching new RPC calls almost immediately instead of
  // running to completion in the background, and we skip writing
  // lastContainerRef when cancelled so a stale fetch can never clobber the
  // pagination cursor a newer fetch is relying on.
  async function getMoreSnaps(
    isCancelled: () => boolean,
    { fromHead = false }: { fromHead?: boolean } = {},
  ): Promise<{ comments: ExtendedComment[]; hasMoreData: boolean; cursor: lastContainerInfo | null }> {
    // The public For You page (no muted tags) is walked on the server in one
    // request a CDN can keep, and can be prefetched. Personal mutes are
    // applied below the hook (visibleComments). If the route fails, the
    // browser walks Hive itself, as it always did.
    if (filterType === 'community' && mutedTagsKey === '') {
      mutedDuringFetchRef.current = new Set();
      try {
        const cursor = fromHead ? null : lastContainerRef.current;
        const force = forceFreshRef.current;
        const page = await fetchCommunityPage(cursor, { force });
        if (isCancelled()) return { comments: [], hasMoreData: true, cursor: null };
        forceFreshRef.current = false;
        if (!fromHead) lastContainerRef.current = page.cursor;
        const visible = page.comments
          .filter(c => !mutedDuringFetchRef.current.has(c.author.toLowerCase()))
          .filter(c => !contentFilterStore.getState().filter(c));
        visible.forEach(c => fetchedPermlinksRef.current.add(c.permlink));
        return { comments: visible, hasMoreData: page.hasMore, cursor: page.cursor };
      } catch {
        if (isCancelled()) return { comments: [], hasMoreData: true, cursor: null };
        // Fall through to the walk below.
      }
    }

    const tag = process.env.NEXT_PUBLIC_HIVE_COMMUNITY_TAG || ''
    const author = "peak.snaps";
    const limit = 3;
    const allFilteredComments: ExtendedComment[] = [];

    let hasMoreData = true; // To track if there are more containers to fetch
    let containersScanned = 0;
    const start = fromHead ? null : lastContainerRef.current;
    let permlink = start?.permlink || "";
    let date = start?.date || new Date().toISOString();

    // Mutes that happened before this snapshot are in the list getMutedList
    // returns (including pending). Clear first so an unmute isn't stuck in
    // the set for the rest of the session; the subscription fills it again
    // if a mute lands while this walk is still scanning.
    mutedDuringFetchRef.current = new Set();
    const mutedList = await mutedAccountsManager.getMutedList(username);
    const hiddenByMute = (account: string) => {
      const name = account.toLowerCase();
      return mutedList.has(name) || mutedDuringFetchRef.current.has(name);
    };

    while (allFilteredComments.length < pageMinSize && hasMoreData && containersScanned < MAX_CONTAINERS_PER_FETCH) {
      if (isCancelled()) break;

      const result = await HiveClient.database.call('get_discussions_by_author_before_date', [
        author,
        permlink,
        date,
        limit,
      ]);

      if (!result.length) {
        hasMoreData = false;
        break;
      }

      containersScanned += result.length;

      const allReplies = await Promise.all(
        result.map((resultItem: any) =>
          HiveClient.database.call("get_content_replies", [author, resultItem.permlink])
        )
      );

      for (let i = 0; i < result.length; i++) {
        const resultItem = result[i];
        const comments = allReplies[i] as ExtendedComment[];

        let filteredComments: ExtendedComment[] = [];

        if (filterType === 'community') {
          filteredComments = filterCommentsByTag(comments, tag);
        } else if (filterType === 'all') {
          filteredComments = comments;
        } else if (filterType === 'following') {
          filteredComments = filterCommentsByFollowing(comments);
        } else if (filterType === 'patrons') {
          filteredComments = filterCommentsByPatrons(comments);
        }

        filteredComments = filteredComments
          .filter(c => !hiddenByMute(c.author))
          .filter(c => !contentFilterStore.getState().filter(c));

        allFilteredComments.push(...filteredComments);

        fetchedPermlinksRef.current.add(resultItem.permlink);

        permlink = resultItem.permlink;
        date = resultItem.created;
      }
    }

    // Update the lastContainerRef state for the next API call — but not if
    // this fetch was cancelled, since a stale fetch's cursor position isn't
    // valid for whatever filter/page is current now.
    if (!isCancelled() && !fromHead) {
      lastContainerRef.current = { permlink, date };
    }

    return { comments: allFilteredComments, hasMoreData, cursor: permlink ? { permlink, date } : start };
  }

  // A For You page the prefetch already brought in, for a tab this hook has
  // not shown yet. Same shape as a saved tab, so the first visit paints it
  // at once instead of showing a spinner for a request that is already done.
  function communityPageFromPrefetch(): FeedSnapshot | undefined {
    if (filterType !== 'community' || mutedTagsKey !== '') return undefined;
    const cached = getFeedCache<ExtendedComment>(COMMUNITY_FEED_KEY);
    if (!cached || cached.items.length === 0) return undefined;
    const visible = cached.items.filter(c => !contentFilterStore.getState().filter(c));
    return {
      comments: visible,
      hasMore: cached.hasMore,
      cursor: cached.cursor,
      permlinks: new Set(visible.map(c => c.permlink)),
      at: cached.fetchedAt,
    };
  }

  // Reset when filter changes. The mount pass keeps a server-rendered public
  // page in place; anything else (following, a logged-in user, muted tags)
  // still clears and refetches.
  useEffect(() => {
    const publicDefault = filterType === 'all' && !username && mutedTagsKey === '';
    if (!leftSeedRef.current && publicDefault && initialPage && initialPage.comments.length > 0 && !skip) {
      return;
    }
    // Another source is covering this tab (blended Latest, For You or
    // Trending pools). Leave what is here alone; it is saved when the
    // visitor moves to a tab this hook serves.
    if (skip) return;
    leftSeedRef.current = true;

    const previousKey = stateKeyRef.current;
    const live = liveRef.current;
    const liveHasPosts = live.hasFetchedOnce && live.comments.length > 0;
    if (previousKey !== feedKey && liveHasPosts) {
      snapshotsRef.current.delete(previousKey);
      snapshotsRef.current.set(previousKey, {
        comments: live.comments,
        hasMore: live.hasMore,
        cursor: lastContainerRef.current,
        permlinks: new Set(fetchedPermlinksRef.current),
        at: lastFetchedAtRef.current,
      });
      while (snapshotsRef.current.size > MAX_SNAPSHOTS) {
        const oldest = snapshotsRef.current.keys().next().value;
        if (oldest === undefined) break;
        snapshotsRef.current.delete(oldest);
      }
    }
    stateKeyRef.current = feedKey;

    // Same tab, and a fetch for it is still running (a first load or a
    // "load more"): the effect re-ran for skip or initialPage only. Let that
    // fetch land; restoring or refreshing here would mark it stale and drop
    // the page it is bringing in.
    if (previousKey === feedKey && isFetchingRef.current) return;

    // The tab's own list: the one on screen when the key did not change
    // (this effect re-ran for another reason), or the saved one.
    const kept: FeedSnapshot | undefined = (previousKey === feedKey
      ? (liveHasPosts
        ? { comments: live.comments, hasMore: live.hasMore, cursor: lastContainerRef.current, permlinks: fetchedPermlinksRef.current, at: lastFetchedAtRef.current }
        : undefined)
      : snapshotsRef.current.get(feedKey)) ?? communityPageFromPrefetch();

    isFetchingRef.current = false;
    if (kept && kept.comments.length > 0) {
      lastContainerRef.current = kept.cursor;
      // The restored list's own age, so leaving again saves it with that
      // age and not the age of the tab we came from.
      lastFetchedAtRef.current = kept.at;
      fetchedPermlinksRef.current = new Set(kept.permlinks);
      setComments(kept.comments);
      setHasMore(kept.hasMore);
      setHasFetchedOnce(true);
      // currentPage is left as it is: it only counts "load more" requests,
      // and resetting it would run the fetch effect for a list we just restored.
      if (Date.now() - kept.at >= FEED_FRESH_MS) {
        // Show the kept posts now; pull the newest ones in behind them.
        pendingRefreshRef.current = true;
        setFetchTrigger(prev => prev + 1);
      } else {
        // Fresh enough. Drop any walk still running for the tab we left, and
        // keep this commit's fetch effect (the mount pass) from paging on.
        fetchGenerationRef.current += 1;
        skipFetchOnceRef.current = true;
        setIsLoading(false);
      }
      return;
    }

    lastContainerRef.current = null;
    fetchedPermlinksRef.current.clear();
    setComments([]);
    setHasMore(true);
    setHasFetchedOnce(false);
    setCurrentPage(1);
    setFetchTrigger(prev => prev + 1);
    // feedKey stands for filterType, username and mutedTagsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedKey, filterType, username, mutedTagsKey, initialPage, skip]);

  // A mute that succeeds while this walk is on screen has to drop that
  // author now. The next page would also hide them once getMutedList
  // refetches, but items already in `comments` are never revisited.
  useEffect(() => {
    return mutedAccountsManager.subscribePersonalMute((author) => {
      const target = author.toLowerCase();
      mutedDuringFetchRef.current.add(target);
      setComments(prev => prev.filter(c => c.author.toLowerCase() !== target));
    });
  }, []);

  // Fetch posts when `currentPage` changes (or when followingListLoaded changes for following filter)
  useEffect(() => {
    // A caller (currently: the blended feed standing in for 'all') is covering
    // this filter already — don't duplicate the RPC walk in the background.
    if (skip) {
      return;
    }
    // The reset effect just put a fresh list on screen. Nothing to fetch.
    if (skipFetchOnceRef.current) {
      return;
    }
    // Mount of the public Latest page: the server already rendered this
    // batch. Pagination (currentPage > 1) and refresh (fetchTrigger > 0)
    // still fetch. `leftSeedRef` flips only when the reset effect actually
    // drops the server page.
    if (
      !leftSeedRef.current &&
      filterType === 'all' &&
      !username &&
      mutedTagsKey === '' &&
      initialPage &&
      initialPage.comments.length > 0 &&
      currentPage === 1 &&
      fetchTrigger === 0
    ) {
      return;
    }
    // Only wait for following list if we're on the following filter
    if (filterType === 'following') {
      if (!followingListLoaded) {
        return; // Wait for following list to load
      }
    }
    // Same idea for the patrons filter — don't filter against an empty map
    // while the patron list is still loading.
    if (filterType === 'patrons' && patronsGate) {
      return;
    }

    const fetchPosts = async () => {
      // Someone else already holds the lock — most commonly the harmless
      // extra effect-instance created by the reset effect's own fetchTrigger
      // bump on the very same mount. Bail without touching the generation
      // counter so the in-flight attempt that does hold the lock is never
      // mistaken for stale.
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      const myGeneration = ++fetchGenerationRef.current;
      // A visit back to a tab that kept its posts: fetch from the head and
      // put what is new on top, without touching the paging cursor.
      const refreshing = pendingRefreshRef.current;
      pendingRefreshRef.current = false;
      setIsLoading(true);
      const isStale = () => fetchGenerationRef.current !== myGeneration;
      try {
        const { comments: newSnaps, hasMoreData, cursor: headCursor } = await getMoreSnaps(isStale, { fromHead: refreshing });
        // A newer generation only exists if some other instance got past the
        // lock above — which only happens after a real filter/page switch
        // force-clears isFetchingRef. That instance's results are the ones
        // that should win, so discard ours.
        if (isStale()) return;
        lastFetchedAtRef.current = Date.now();

        if (refreshing) {
          // The head page has to meet the kept list. If none of its posts
          // are already on screen (and the walk did not reach the end),
          // more was posted while the visitor was away than one page holds.
          // Putting it on top would leave a hole between it and the kept
          // posts that paging never fills (the cursor is at the kept tail),
          // so start the tab over from the head page instead.
          const kept = new Set(liveRef.current.comments.map(postKey));
          const meetsKept = !hasMoreData || newSnaps.some((snap) => kept.has(postKey(snap)));
          if (!meetsKept) {
            lastContainerRef.current = headCursor;
            fetchedPermlinksRef.current = new Set(newSnaps.map((snap) => snap.permlink));
            setHasMore(hasMoreData);
            setComments(newSnaps.filter((snap) => !mutedDuringFetchRef.current.has(snap.author.toLowerCase())));
            return;
          }
          setComments((prevPosts) => {
            const blocked = mutedDuringFetchRef.current;
            const have = new Set(prevPosts.map((post) => post.permlink));
            const fresh = newSnaps.filter((snap) => !blocked.has(snap.author.toLowerCase()) && !have.has(snap.permlink));
            return fresh.length === 0 ? prevPosts : [...fresh, ...prevPosts];
          });
          return;
        }

        setHasMore(hasMoreData);

        setComments((prevPosts) => {
          const blocked = mutedDuringFetchRef.current;
          const visible = (post: ExtendedComment) => !blocked.has(post.author.toLowerCase());
          const existingPermlinks = new Set(prevPosts.map((post) => post.permlink));
          const uniqueSnaps = newSnaps.filter((snap) => visible(snap) && !existingPermlinks.has(snap.permlink));
          // Recheck at commit time: replies filtered before the mute are
          // already in newSnaps, and this update can land after the
          // subscription has stripped that author from the loaded page.
          return [...prevPosts, ...uniqueSnaps].filter(visible);
        });
      } catch (err) {
        if (!isStale()) console.error('Error fetching posts:', err);
      } finally {
        if (!isStale()) {
          setIsLoading(false);
          setHasFetchedOnce(true);
          isFetchingRef.current = false;
        }
      }
    };

    fetchPosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, fetchTrigger, patronsGate, skip]);

  // The skip above covers one commit only.
  useEffect(() => {
    skipFetchOnceRef.current = false;
  });

  // Load the next page with throttling — ref-based so the flag survives re-renders
  const loadNextPage = useCallback(() => {
    if (isLoading || !hasMore || isThrottledRef.current) return;
    isThrottledRef.current = true;
    setCurrentPage((prevPage) => prevPage + 1);
    setTimeout(() => { isThrottledRef.current = false; }, 1000);
  }, [isLoading, hasMore]);

  const refresh = () => {
    forceFreshRef.current = true;
    pendingRefreshRef.current = false;
    lastContainerRef.current = null;
    fetchedPermlinksRef.current.clear();
    isFetchingRef.current = false;
    setComments([]);
    setHasMore(true);
    setHasFetchedOnce(false);
    setCurrentPage(1);
    setFetchTrigger(prev => prev + 1);
  };

  // A comment fetched into `comments` above is never revisited by the walk
  // above — the pagination cursor only moves forward, and the dedup-by-
  // permlink check in the fetch effect drops any later re-fetch of the same
  // item. So its active_votes/payout stay frozen at whatever they were the
  // moment it was first loaded, even as real votes (from anyone) land on it
  // afterward — confirmed live against chain data, not a display bug. Called
  // after casting a vote to reconcile the optimistic guess with the real
  // settled value; incidentally also picks up any other concurrent votes on
  // the same item. Leaves the existing (optimistic) data in place on
  // failure rather than blanking it out.
  const refreshComment = useCallback(async (author: string, permlink: string) => {
    try {
      const fresh = await getPost(author, permlink);
      setComments(prev => prev.map(c =>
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
      ));
    } catch {
      // Leave the optimistic value in place — same fallback spirit as
      // calculateDelta's catch in useVoteCalculator.ts.
    }
  }, []);

  // Overlay on top of the walk filter: covers the SSR seed (community mutes
  // only) and any mute that landed after a page was already committed.
  const visibleComments = useMemo(
    () => filterMutedAuthors(comments, personalMutedSet),
    [comments, personalMutedSet],
  );

  return { comments: visibleComments, isLoading, loadNextPage, hasMore, hasFetchedOnce, currentPage, refresh, refreshComment };
};
