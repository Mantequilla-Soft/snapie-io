// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useTrendingFeed } from './useTrendingFeed';
import { compileFilter, type ContentFilter } from '@snapie/content-filter';
import { getFeedCache, resetFeedCacheForTests, FEED_FRESH_MS } from '@/lib/feed/feedCache';
import { prefetchDiscoveryFeed } from '@/lib/feed/discoveryFeedClient';

const NONE: ContentFilter = () => false;
const MUTE_SCROBBLE = compileFilter([{ kind: 'tag', tag: 'scrobblelife' }]);

// Server pools only bake community mutes into the shared cache. Personal
// account mutes and muted tags are applied client-side here.

function item(permlink: string, tags: string[], author = 'someone') {
  return { author, permlink, created: new Date().toISOString(), json_metadata: JSON.stringify({ tags }), children: 0 };
}

const personalMuteListeners = vi.hoisted(() => new Set<(author: string) => void>());
const getMutedListMock = vi.hoisted(() =>
  vi.fn(async (username?: string) => {
    if (username === 'viewer') return new Set(['spammer']);
    return new Set<string>();
  }),
);

vi.mock('@/lib/hive/muted-accounts', () => ({
  mutedAccountsManager: {
    getMutedList: (username?: string) => getMutedListMock(username),
    subscribePersonalMute: (listener: (author: string) => void) => {
      personalMuteListeners.add(listener);
      return () => personalMuteListeners.delete(listener);
    },
  },
}));

const getPostMock = vi.fn();
vi.mock('@/lib/hive/client-functions', () => ({
  getPost: (...args: unknown[]) => getPostMock(...args),
}));

beforeEach(() => {
  resetFeedCacheForTests();
  getPostMock.mockReset();
  getMutedListMock.mockClear();
  personalMuteListeners.clear();
  global.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      items: [item('good', ['hive']), item('spammy', ['scrobblelife'])],
      hasMore: false,
    }),
  }) as Response);
});

describe('useTrendingFeed mute-tag filtering', () => {
  it('excludes a page item carrying a muted tag', async () => {
    const { result } = renderHook(() => useTrendingFeed({ enabled: true, filter: MUTE_SCROBBLE }));

    await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));

    const permlinks = result.current.comments.map(c => c.permlink);
    expect(permlinks).toContain('good');
    expect(permlinks).not.toContain('spammy');
  });

  it('includes everything when no tags are muted', async () => {
    const { result } = renderHook(() => useTrendingFeed({ enabled: true }));

    await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
    expect(result.current.comments.map(c => c.permlink)).toEqual(expect.arrayContaining(['good', 'spammy']));
  });

  it('re-filters already-fetched pages instantly when a tag is muted, without a new fetch', async () => {
    const { result, rerender } = renderHook(
      ({ filter }) => useTrendingFeed({ enabled: true, filter }),
      { initialProps: { filter: NONE } },
    );

    await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
    const fetchCallsAfterInitialLoad = (global.fetch as any).mock.calls.length;

    rerender({ filter: MUTE_SCROBBLE });

    expect(result.current.comments.map(c => c.permlink)).not.toContain('spammy');
    expect((global.fetch as any).mock.calls.length).toBe(fetchCallsAfterInitialLoad);
  });
});

describe('useTrendingFeed personal mute filtering', () => {
  it('hides a personally muted author for a logged-in viewer', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        items: [
          item('keep', ['hive'], 'goodauthor'),
          item('gone', ['hive'], 'spammer'),
        ],
        hasMore: false,
      }),
    }) as Response);

    const { result } = renderHook(() => useTrendingFeed({ enabled: true, username: 'viewer' }));

    await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
    await waitFor(() => {
      expect(result.current.comments.map(c => c.permlink)).toEqual(['keep']);
    });
    expect(getMutedListMock).toHaveBeenCalledWith('viewer');
  });

  it('drops a freshly muted author from already-fetched pages', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        items: [
          item('keep', ['hive'], 'goodauthor'),
          item('gone', ['hive'], 'newlymuted'),
        ],
        hasMore: false,
      }),
    }) as Response);

    const { result } = renderHook(() => useTrendingFeed({ enabled: true, username: 'viewer' }));
    await waitFor(() => expect(result.current.comments).toHaveLength(2));

    act(() => {
      personalMuteListeners.forEach(listener => listener('newlymuted'));
    });

    expect(result.current.comments.map(c => c.permlink)).toEqual(['keep']);
  });
});

describe('useTrendingFeed.refreshComment', () => {
  function candidate(permlink: string, overrides: Record<string, unknown> = {}) {
    return {
      author: 'someone',
      permlink,
      created: '2026-08-29T00:00:00',
      json_metadata: JSON.stringify({ tags: [] }),
      active_votes: [],
      pending_payout_value: '0.000 HBD',
      total_payout_value: '0.000 HBD',
      curator_payout_value: '0.000 HBD',
      net_rshares: 0,
      ...overrides,
    };
  }

  it("patches only the matching item's vote/payout fields, leaving others and array order untouched", async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        items: [
          candidate('target', { active_votes: [{ voter: 'alice' }] }),
          candidate('bystander', { active_votes: [{ voter: 'bob' }] }),
        ],
        hasMore: false,
      }),
    }) as Response);

    const { result } = renderHook(() => useTrendingFeed({ enabled: true }));
    await waitFor(() => expect(result.current.comments).toHaveLength(2));

    getPostMock.mockResolvedValueOnce({
      active_votes: [{ voter: 'alice' }, { voter: 'carol' }],
      pending_payout_value: '0.164 HBD',
      total_payout_value: '0.000 HBD',
      curator_payout_value: '0.000 HBD',
      net_rshares: 2548588774622,
    });

    await act(async () => {
      await result.current.refreshComment('someone', 'target');
    });

    const [first, second] = result.current.comments as any[];
    expect(first.permlink).toBe('target');
    expect(second.permlink).toBe('bystander');

    expect(first.pending_payout_value).toBe('0.164 HBD');
    expect(first.active_votes).toHaveLength(2);

    expect(second.pending_payout_value).toBe('0.000 HBD');
    expect(second.active_votes).toHaveLength(1);

    expect(getPostMock).toHaveBeenCalledWith('someone', 'target');
  });

  it('writes the reconciled votes into the restore cache, so a quick return keeps them', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ items: [candidate('target', { active_votes: [{ voter: 'alice' }] })], hasMore: false }),
    }) as Response);
    const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
    await waitFor(() => expect(result.current.comments).toHaveLength(1));
    getPostMock.mockResolvedValueOnce({
      active_votes: [{ voter: 'alice' }, { voter: 'carol' }],
      pending_payout_value: '0.164 HBD',
      total_payout_value: '0.000 HBD',
      curator_payout_value: '0.000 HBD',
      net_rshares: 1,
    });
    await act(async () => { await result.current.refreshComment('someone', 'target'); });

    // Leave and come back inside the fresh window: restored from the cache.
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect((result.current.comments[0] as any).active_votes).toHaveLength(2);
    expect((result.current.comments[0] as any).pending_payout_value).toBe('0.164 HBD');
  });

  it('leaves the existing data in place if the refetch fails', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ items: [candidate('target')], hasMore: false }),
    }) as Response);

    const { result } = renderHook(() => useTrendingFeed({ enabled: true }));
    await waitFor(() => expect(result.current.comments).toHaveLength(1));

    getPostMock.mockRejectedValueOnce(new Error('node unreachable'));

    await act(async () => {
      await result.current.refreshComment('someone', 'target');
    });

    expect((result.current.comments[0] as any).pending_payout_value).toBe('0.000 HBD');
  });
});

// A tab that is switched away from keeps its posts. Coming back shows them
// at once (no spinner) and refreshes the top of the list in the background.
describe('useTrendingFeed keeps its data', () => {
  function pageResponse(permlinks: string[], hasMore = false) {
    return {
      ok: true,
      json: async () => ({ items: permlinks.map(p => item(p, ['hive'])), hasMore }),
    } as Response;
  }

  it('does not clear the list when the tab becomes inactive', async () => {
    const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
    await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
    expect(result.current.comments).toHaveLength(2);

    rerender({ enabled: false });

    expect(result.current.comments).toHaveLength(2);
    expect(result.current.hasFetchedOnce).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });

  it('shows kept posts on return with no loading state, and merges the refresh on top', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
      expect((global.fetch as any).mock.calls).toHaveLength(1);

      rerender({ enabled: false });
      // Old enough that the tab refreshes when it comes back.
      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      let release: (res: Response) => void = () => undefined;
      global.fetch = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));

      rerender({ enabled: true });

      // Instantly: the old posts, and nothing that would render a spinner.
      expect(result.current.comments.map(c => c.permlink)).toEqual(['good', 'spammy']);
      expect(result.current.hasFetchedOnce).toBe(true);
      expect(result.current.isLoading).toBe(false);
      expect((global.fetch as any).mock.calls).toHaveLength(1);

      await act(async () => { release(pageResponse(['brand-new', 'good'])); });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['brand-new', 'good', 'spammy']));
      expect(result.current.isLoading).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('replaces the list when the refreshed first page does not meet it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
      rerender({ enabled: false });
      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      global.fetch = vi.fn(async () => pageResponse(['n1', 'n2'], true));

      rerender({ enabled: true });

      // Nothing in common: the old posts go, rather than sitting below a
      // hole that paging (which resumes after them) would never fill.
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['n1', 'n2']));
      expect(result.current.hasMore).toBe(true);

      // Paging restarts right after the new page.
      global.fetch = vi.fn(async () => pageResponse(['n3']));
      await act(async () => { result.current.loadNextPage(); });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['n1', 'n2', 'n3']));
      expect(String((global.fetch as any).mock.calls[0][0])).toContain('offset=2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the posts on an error response, and tries again on the next return', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
      rerender({ enabled: false });
      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      global.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'down' }) } as Response));

      rerender({ enabled: true });
      await waitFor(() => expect((global.fetch as any).mock.calls).toHaveLength(1));
      await act(async () => { await Promise.resolve(); });
      expect(result.current.comments.map(c => c.permlink)).toEqual(['good', 'spammy']);

      // Not stamped fresh: coming back right away refreshes again.
      rerender({ enabled: false });
      rerender({ enabled: true });
      await waitFor(() => expect((global.fetch as any).mock.calls).toHaveLength(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it('runs a "load more" that came in during the quiet refresh once it is done', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      global.fetch = vi.fn(async () => pageResponse(['p1', 'p2'], true));
      const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['p1', 'p2']));
      rerender({ enabled: false });
      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      let release: (res: Response) => void = () => undefined;
      global.fetch = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));

      rerender({ enabled: true });
      await act(async () => { result.current.loadNextPage(); });
      expect((global.fetch as any).mock.calls).toHaveLength(1);

      global.fetch = vi.fn(async () => pageResponse(['p3']));
      await act(async () => { release(pageResponse(['p1', 'p2'], true)); });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['p1', 'p2', 'p3']));
      expect(String((global.fetch as any).mock.calls[0][0])).toContain('offset=2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('restarts paging from the refreshed first page, reading past pages already on screen', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      global.fetch = vi.fn(async () => pageResponse(['p1', 'p2'], true));
      const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['p1', 'p2']));
      rerender({ enabled: false });
      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      global.fetch = vi.fn(async () => pageResponse(['new', 'p1'], true));
      rerender({ enabled: true });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['new', 'p1', 'p2']));

      // The rebuilt pool is read from just after its new first page. Its
      // next page only holds p2 (on screen), so the one after is read too.
      global.fetch = vi.fn(async (url: unknown) => (String(url).includes('offset=2') ? pageResponse(['p2'], true) : pageResponse(['p9'])));
      await act(async () => { result.current.loadNextPage(); });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['new', 'p1', 'p2', 'p9']));
      expect((global.fetch as any).mock.calls.map((call: unknown[]) => String(call[0]).match(/offset=\d+/)?.[0])).toEqual(['offset=2', 'offset=3']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the posts when the background refresh fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
      rerender({ enabled: false });
      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      global.fetch = vi.fn(async () => { throw new Error('offline'); });

      rerender({ enabled: true });
      await waitFor(() => expect((global.fetch as any).mock.calls).toHaveLength(1));
      await act(async () => { await Promise.resolve(); });

      expect(result.current.comments.map(c => c.permlink)).toEqual(['good', 'spammy']);
      expect(result.current.hasMore).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not refetch a page that is still fresh', async () => {
    const { result, rerender } = renderHook(({ enabled }) => useTrendingFeed({ enabled }), { initialProps: { enabled: true } });
    await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(result.current.comments).toHaveLength(2);
    expect((global.fetch as any).mock.calls).toHaveLength(1);
  });

  it('remembers each tag set on its own', async () => {
    global.fetch = vi.fn(async (url: any) => (
      String(url).includes('tags=a') ? pageResponse(['from-a']) : pageResponse(['from-b'])
    ));
    const { result, rerender } = renderHook(
      ({ extraQuery }) => useTrendingFeed({ enabled: true, endpoint: '/api/discovery/foryou-warm', extraQuery }),
      { initialProps: { extraQuery: 'tags=a' } },
    );
    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['from-a']));

    rerender({ extraQuery: 'tags=b' });
    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['from-b']));

    rerender({ extraQuery: 'tags=a' });
    expect(result.current.comments.map(c => c.permlink)).toEqual(['from-a']);
    expect((global.fetch as any).mock.calls).toHaveLength(2);
  });
});

describe('prefetched For You pool', () => {
  it('is on screen the moment the tab opens, with no request of its own', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ items: [item('p1', ['hive']), item('p2', ['hive'])], hasMore: true }),
    }) as Response);
    await prefetchDiscoveryFeed('/api/discovery/foryou-warm', 'tags=a&username=viewer');
    expect((global.fetch as any).mock.calls).toHaveLength(1);
    expect((global.fetch as any).mock.calls[0][0]).toBe('/api/discovery/foryou-warm?limit=10&offset=0&tags=a&username=viewer');
    expect(getFeedCache('/api/discovery/foryou-warm?tags=a&username=viewer')?.items).toHaveLength(2);

    const { result } = renderHook(() => useTrendingFeed({
      enabled: true,
      endpoint: '/api/discovery/foryou-warm',
      extraQuery: 'tags=a&username=viewer',
    }));

    expect(result.current.comments.map(c => c.permlink)).toEqual(['p1', 'p2']);
    expect(result.current.hasFetchedOnce).toBe(true);
    expect(result.current.hasMore).toBe(true);
    expect((global.fetch as any).mock.calls).toHaveLength(1);
  });

  it('is shared with a click that lands while the prefetch is still running', async () => {
    let release: (res: Response) => void = () => undefined;
    global.fetch = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    const pending = prefetchDiscoveryFeed('/api/discovery/foryou-candidates', '');

    const { result } = renderHook(() => useTrendingFeed({ enabled: true, endpoint: '/api/discovery/foryou-candidates', extraQuery: '' }));
    expect((global.fetch as any).mock.calls).toHaveLength(1);

    await act(async () => {
      release({ ok: true, json: async () => ({ items: [item('x', ['hive'])], hasMore: false }) } as Response);
      await pending;
    });
    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['x']));
    expect((global.fetch as any).mock.calls).toHaveLength(1);
  });

  it('does not prefetch twice, and swallows a failure', async () => {
    global.fetch = vi.fn(async () => { throw new Error('offline'); });
    await expect(prefetchDiscoveryFeed('/api/discovery/snap-candidates', '')).resolves.toBeUndefined();
    expect(getFeedCache('/api/discovery/snap-candidates?')).toBeUndefined();

    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ items: [item('y', ['hive'])], hasMore: false }) }) as Response);
    await prefetchDiscoveryFeed('/api/discovery/snap-candidates', '');
    await prefetchDiscoveryFeed('/api/discovery/snap-candidates', '');
    expect((global.fetch as any).mock.calls).toHaveLength(1);
  });
});
