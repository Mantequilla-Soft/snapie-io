// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useSnaps } from './useSnaps';
import type { ExtendedComment } from './useComments';
import type { PublicSnapPage } from '@/lib/hive/publicSnapPage';
import { FEED_FRESH_MS, getFeedCache, resetFeedCacheForTests } from '@/lib/feed/feedCache';
import { prefetchCommunityFeed, COMMUNITY_FEED_KEY } from '@/lib/feed/communityFeedClient';

// Same isolation/mocking approach as useComments.test.tsx.

vi.mock('./usePatronStatus', () => ({
  usePatronStatus: () => ({ byAccount: new Set<string>(), getTier: () => null, isLoading: false }),
}));

vi.mock('@/hooks/useContentFilter', async () => {
  const { compileFilter } = await import('@snapie/content-filter');
  const tags = () => ([] as string[]);
  return {
    useContentFilter: () => ({ filter: compileFilter(tags().map(tag => ({ kind: 'tag' as const, tag }))), key: tags().join(',') }),
  };
});
vi.mock('@/lib/contentFilter/store', async () => {
  const { compileFilter } = await import('@snapie/content-filter');
  return {
    contentFilterStore: { getState: () => ({ filter: compileFilter((([] as string[])).map(tag => ({ kind: 'tag' as const, tag }))) }) },
  };
});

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

const databaseCallMock = vi.fn();
vi.mock('@/lib/hive/hiveclient', () => ({
  default: { database: { call: (...args: unknown[]) => databaseCallMock(...args) } },
}));

const getPostMock = vi.fn();
vi.mock('@/lib/hive/client-functions', () => ({
  getFollowing: vi.fn(async () => []),
  getPost: (...args: unknown[]) => getPostMock(...args),
}));

const COMMUNITY_TAG = 'testtag';

function container(permlink: string) {
  return { permlink, created: '2026-08-29T00:00:00', author: 'peak.snaps' };
}

function reply(permlink: string, overrides: Record<string, unknown> = {}) {
  return {
    author: 'someone',
    permlink,
    created: '2026-08-29T00:00:00',
    json_metadata: JSON.stringify({ tags: [COMMUNITY_TAG] }),
    active_votes: [],
    pending_payout_value: '0.000 HBD',
    total_payout_value: '0.000 HBD',
    curator_payout_value: '0.000 HBD',
    net_rshares: 0,
    ...overrides,
  };
}

beforeEach(() => {
  resetFeedCacheForTests();
  databaseCallMock.mockReset();
  getPostMock.mockReset();
  getMutedListMock.mockClear();
  getMutedListMock.mockImplementation(async (username?: string) => {
    if (username === 'viewer') return new Set(['spammer']);
    return new Set<string>();
  });
  personalMuteListeners.clear();
  process.env.NEXT_PUBLIC_HIVE_COMMUNITY_TAG = COMMUNITY_TAG;
});

describe('useSnaps.refreshComment', () => {
  it("patches only the matching comment's vote/payout fields, leaving others and array order untouched", async () => {
    // One container with two replies, both matching the community tag —
    // enough for a single fetch pass to populate `comments` (pageMinSize is
    // 10, but the walk stops once the container source is exhausted).
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([container('c1')])); // get_discussions_by_author_before_date
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([ // get_content_replies
      reply('target', { active_votes: [{ voter: 'alice' }] }),
      reply('bystander', { active_votes: [{ voter: 'bob' }] }),
    ]));
    databaseCallMock.mockImplementation(() => Promise.resolve([])); // no more containers — stop the walk

    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));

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

    // pending_payout_value isn't declared on ExtendedComment's dhive-derived
    // type (same reason lib/hive/client-functions.ts's getPayoutValue takes
    // `post: any`) even though it's a real field on the actual JSON — cast
    // the same way for these reads.
    const [first, second] = result.current.comments as any[];
    // Order is preserved (map, not filter+push).
    expect(first.permlink).toBe('target');
    expect(second.permlink).toBe('bystander');

    // The targeted comment picked up the fresh data...
    expect(first.pending_payout_value).toBe('0.164 HBD');
    expect(first.active_votes).toHaveLength(2);

    // ...and the untouched one is genuinely untouched.
    expect(second.pending_payout_value).toBe('0.000 HBD');
    expect(second.active_votes).toHaveLength(1);

    expect(getPostMock).toHaveBeenCalledWith('someone', 'target');
  });

  it('leaves the existing data in place if the refetch fails', async () => {
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([container('c1')])); // get_discussions_by_author_before_date
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([reply('target')])); // get_content_replies
    databaseCallMock.mockImplementation(() => Promise.resolve([])); // no more containers — stop the walk

    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    await waitFor(() => expect(result.current.comments).toHaveLength(1));

    getPostMock.mockRejectedValueOnce(new Error('node unreachable'));

    await act(async () => {
      await result.current.refreshComment('someone', 'target');
    });

    expect((result.current.comments[0] as any).pending_payout_value).toBe('0.000 HBD');
  });

  it('hides a personally muted author for a logged-in viewer', async () => {
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([container('c1')]));
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([
      reply('keep', { author: 'goodauthor' }),
      reply('gone', { author: 'spammer' }),
      reply('also-gone', { author: 'Spammer' }),
    ]));
    databaseCallMock.mockImplementation(() => Promise.resolve([]));

    const { result } = renderHook(() => useSnaps({ filterType: 'community', username: 'viewer' }));

    await waitFor(() => {
      expect(result.current.comments.map(c => c.permlink)).toEqual(['keep']);
    });
    expect(getMutedListMock).toHaveBeenCalledWith('viewer');
  });

  it('drops a muted author from the loaded walk immediately', async () => {
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([container('c1')]));
    databaseCallMock.mockImplementationOnce(() => Promise.resolve([
      reply('keep', { author: 'goodauthor' }),
      reply('gone', { author: 'spammer' }),
      reply('also-gone', { author: 'Spammer' }),
    ]));
    databaseCallMock.mockImplementation(() => Promise.resolve([]));

    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    await waitFor(() => expect(result.current.comments).toHaveLength(3));

    act(() => {
      personalMuteListeners.forEach(listener => listener('spammer'));
    });

    expect(result.current.comments.map(c => c.permlink)).toEqual(['keep']);
  });

  it('does not append replies from an author muted while the walk is in flight', async () => {
    let releaseSecond!: () => void;
    const gate = new Promise<void>(resolve => { releaseSecond = resolve; });
    let waitingForSecond = false;

    databaseCallMock.mockImplementation(async (method: string, params?: unknown[]) => {
      const args = Array.isArray(params) ? params : [];
      if (method === 'get_discussions_by_author_before_date') {
        const startPermlink = String(args[1] ?? '');
        if (!startPermlink) return [container('c1')];
        if (startPermlink === 'c1') {
          waitingForSecond = true;
          await gate;
          return [container('c2')];
        }
        return [];
      }
      const containerPermlink = String(args[1] ?? '');
      if (containerPermlink === 'c1') {
        return [
          reply('keep-1', { author: 'goodauthor' }),
          reply('spam-1', { author: 'spammer' }),
        ];
      }
      if (containerPermlink === 'c2') {
        return [
          reply('keep-2', { author: 'goodauthor' }),
          reply('spam-2', { author: 'Spammer' }),
        ];
      }
      return [];
    });

    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    await waitFor(() => expect(waitingForSecond).toBe(true));

    act(() => {
      personalMuteListeners.forEach(listener => listener('spammer'));
    });
    releaseSecond();

    await waitFor(() => {
      expect(result.current.comments.map(c => c.permlink)).toEqual(['keep-1', 'keep-2']);
    });
  });
});

describe('useSnaps initial server page', () => {
  const seed: PublicSnapPage = {
    comments: [reply('already', { author: 'alice', body: 'from the server' }) as unknown as ExtendedComment],
    hasMore: true,
    cursor: { permlink: 'container-1', date: '2026-08-29T00:00:00' },
  };

  it('hydrates the public Latest page without refetching it', async () => {
    const { result } = renderHook(() => useSnaps({ filterType: 'all', initialPage: seed }));

    expect(result.current.comments.map(c => c.permlink)).toEqual(['already']);
    expect(result.current.hasFetchedOnce).toBe(true);
    expect(result.current.isLoading).toBe(false);

    await act(async () => {});
    expect(databaseCallMock).not.toHaveBeenCalled();
  });

  it('continues infinite scroll from the server cursor', async () => {
    databaseCallMock.mockResolvedValue([]);
    const { result } = renderHook(() => useSnaps({ filterType: 'all', initialPage: seed }));

    await act(async () => {
      result.current.loadNextPage();
    });

    await waitFor(() => expect(databaseCallMock).toHaveBeenCalled());
    const [method, args] = databaseCallMock.mock.calls[0];
    expect(method).toBe('get_discussions_by_author_before_date');
    expect(args[1]).toBe('container-1');
    expect(args[2]).toBe('2026-08-29T00:00:00');
  });

  it('refetches when a logged-in username arrives', async () => {
    databaseCallMock.mockResolvedValue([]);
    const { result, rerender } = renderHook(
      ({ username }: { username?: string }) => useSnaps({ filterType: 'all', username, initialPage: seed }),
      { initialProps: { username: undefined as string | undefined } }
    );

    expect(databaseCallMock).not.toHaveBeenCalled();
    rerender({ username: 'alice' });

    await waitFor(() => expect(databaseCallMock).toHaveBeenCalled());
    expect(result.current.comments).toEqual([]);
  });

  it('appends the rest of a trimmed container without duplicating or skipping the seed prefix', async () => {
    const prefix: PublicSnapPage = {
      comments: [reply('a'), reply('b')] as unknown as ExtendedComment[],
      hasMore: true,
      cursor: null,
    };
    databaseCallMock
      .mockResolvedValueOnce([container('c1')])
      .mockResolvedValueOnce([reply('a'), reply('b'), reply('c'), reply('d')])
      .mockResolvedValue([]);

    const { result } = renderHook(() => useSnaps({ filterType: 'all', initialPage: prefix }));
    expect(result.current.comments.map(c => c.permlink)).toEqual(['a', 'b']);

    await act(async () => {
      result.current.loadNextPage();
    });

    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['a', 'b', 'c', 'd']));
    const [method, args] = databaseCallMock.mock.calls[0];
    expect(method).toBe('get_discussions_by_author_before_date');
    expect(args[1]).toBe('');
    const permlinks = result.current.comments.map(c => c.permlink);
    expect(new Set(permlinks).size).toBe(permlinks.length);
  });

  it('resumes after the last fully consumed container and dedupes the spilled prefix', async () => {
    const prefix: PublicSnapPage = {
      comments: [reply('a'), reply('b'), reply('c')] as unknown as ExtendedComment[],
      hasMore: true,
      cursor: { permlink: 'c1', date: '2026-08-29T00:00:00' },
    };
    databaseCallMock
      .mockResolvedValueOnce([container('c2')])
      .mockResolvedValueOnce([reply('c'), reply('d'), reply('e')])
      .mockResolvedValue([]);

    const { result } = renderHook(() => useSnaps({ filterType: 'all', initialPage: prefix }));

    await act(async () => {
      result.current.loadNextPage();
    });

    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['a', 'b', 'c', 'd', 'e']));
    const [method, args] = databaseCallMock.mock.calls[0];
    expect(method).toBe('get_discussions_by_author_before_date');
    expect(args[1]).toBe('c1');
    expect(args[2]).toBe('2026-08-29T00:00:00');
  });
});

// Each tab keeps its posts. Leaving one and coming back shows the list at once
// and refreshes its top in the background.
describe('useSnaps keeps each tab\'s posts', () => {
  const repliesByContainer: Record<string, ReturnType<typeof reply>[]> = {};
  let head = 'c1';

  function walkOnly() {
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      if (method === 'get_discussions_by_author_before_date') {
        return (args as string[])[1] === '' ? [container(head)] : [];
      }
      if (method === 'get_content_replies') return repliesByContainer[(args as string[])[1]] ?? [];
      return [];
    });
  }

  beforeEach(() => {
    head = 'c1';
    for (const key of Object.keys(repliesByContainer)) delete repliesByContainer[key];
    repliesByContainer.c1 = [reply('a'), reply('b')];
    repliesByContainer.c2 = [reply('z'), reply('a')];
    walkOnly();
  });

  it('shows the kept posts at once when returning to a tab, with no loading state', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { result, rerender } = renderHook(
        ({ filterType }: { filterType: 'all' | 'patrons' }) => useSnaps({ filterType }),
        { initialProps: { filterType: 'all' as 'all' | 'patrons' } },
      );
      await waitFor(() => expect(result.current.comments.map(c => c.permlink).sort()).toEqual(['a', 'b']));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      rerender({ filterType: 'patrons' });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
      expect(result.current.comments).toEqual([]);

      // Back inside the fresh window: the list is there on the same render
      // pass, and nothing is fetched.
      databaseCallMock.mockClear();
      rerender({ filterType: 'all' });
      expect(result.current.comments.map(c => c.permlink).sort()).toEqual(['a', 'b']);
      expect(result.current.hasFetchedOnce).toBe(true);
      expect(result.current.isLoading).toBe(false);
      await act(async () => {});
      expect(databaseCallMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not page on when a tab that had loaded more pages is restored', async () => {
    repliesByContainer.c0 = Array.from({ length: 10 }, (_, i) => reply(`old${i}`));
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      const permlink = (args as string[])[1];
      if (method === 'get_discussions_by_author_before_date') {
        if (permlink === '') return [container('c1')];
        return permlink === 'c1' ? [container('c0')] : [];
      }
      return repliesByContainer[permlink] ?? [];
    });
    const { result, rerender } = renderHook(
      ({ filterType }: { filterType: 'all' | 'patrons' }) => useSnaps({ filterType }),
      { initialProps: { filterType: 'all' as 'all' | 'patrons' } },
    );
    await waitFor(() => expect(result.current.comments).toHaveLength(12));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.hasMore).toBe(true);
    await act(async () => { result.current.loadNextPage(); });
    await waitFor(() => expect(result.current.currentPage).toBe(2));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    rerender({ filterType: 'patrons' });
    await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
    databaseCallMock.mockClear();
    rerender({ filterType: 'all' });
    await act(async () => {});

    expect(result.current.comments).toHaveLength(12);
    expect(databaseCallMock).not.toHaveBeenCalled();
  });

  it('refreshes a stale tab in the background and puts new posts on top', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { result, rerender } = renderHook(
        ({ filterType }: { filterType: 'all' | 'patrons' }) => useSnaps({ filterType }),
        { initialProps: { filterType: 'all' as 'all' | 'patrons' } },
      );
      await waitFor(() => expect(result.current.comments).toHaveLength(2));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      rerender({ filterType: 'patrons' });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));

      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      head = 'c2';
      rerender({ filterType: 'all' });

      // Kept posts first, before any request has come back.
      expect(result.current.comments.map(c => c.permlink).sort()).toEqual(['a', 'b']);
      expect(result.current.hasFetchedOnce).toBe(true);

      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toContain('z'));
      expect(result.current.comments.map(c => c.permlink).sort()).toEqual(['a', 'b', 'z']);
      // The refresh began at the newest container, not at the paging cursor.
      const firstContainerCall = databaseCallMock.mock.calls.find(call => call[0] === 'get_discussions_by_author_before_date');
      expect(firstContainerCall?.[1][1]).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts the tab over when more was posted while away than one page holds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { result, rerender } = renderHook(
        ({ filterType }: { filterType: 'all' | 'patrons' }) => useSnaps({ filterType }),
        { initialProps: { filterType: 'all' as 'all' | 'patrons' } },
      );
      await waitFor(() => expect(result.current.comments).toHaveLength(2));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      rerender({ filterType: 'patrons' });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));

      // A full page of new posts in cN, and c1 (the kept posts) behind it.
      repliesByContainer.cN = Array.from({ length: 10 }, (_, i) => reply(`new${i}`));
      databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
        const permlink = (args as string[])[1];
        if (method === 'get_discussions_by_author_before_date') {
          if (permlink === '') return [container('cN')];
          return permlink === 'cN' ? [container('c1')] : [];
        }
        return repliesByContainer[permlink] ?? [];
      });
      vi.setSystemTime(Date.now() + FEED_FRESH_MS + 1000);
      rerender({ filterType: 'all' });

      // The head page does not meet the kept posts, so it replaces them
      // instead of sitting on top of a hole.
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toContain('new0'));
      expect(result.current.comments).toHaveLength(10);
      expect(result.current.hasMore).toBe(true);
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      // Paging goes on from the head page, so the older posts come back next.
      await act(async () => { result.current.loadNextPage(); });
      await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(expect.arrayContaining(['a', 'b'])));
      expect(result.current.comments).toHaveLength(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a running "load more" land when the effect re-runs for the same tab', async () => {
    repliesByContainer.c1 = Array.from({ length: 10 }, (_, i) => reply(`top${i}`));
    repliesByContainer.c0 = [reply('old0'), reply('old1')];
    let releaseC0: () => void = () => {};
    const c0Gate = new Promise<void>((resolve) => { releaseC0 = resolve; });
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      const permlink = (args as string[])[1];
      if (method === 'get_discussions_by_author_before_date') {
        if (permlink === '') return [container('c1')];
        return permlink === 'c1' ? [container('c0')] : [];
      }
      if (permlink === 'c0') await c0Gate;
      return repliesByContainer[permlink] ?? [];
    });
    const { result, rerender } = renderHook(
      ({ skip }: { skip: boolean }) => useSnaps({ filterType: 'all', skip }),
      { initialProps: { skip: false } },
    );
    await waitFor(() => expect(result.current.comments).toHaveLength(10));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => { result.current.loadNextPage(); });
    await waitFor(() => expect(databaseCallMock).toHaveBeenCalledWith('get_content_replies', ['peak.snaps', 'c0']));

    // Another source covers the tab for a moment, then hands it back.
    rerender({ skip: true });
    rerender({ skip: false });

    await act(async () => { releaseC0(); });
    await waitFor(() => expect(result.current.comments).toHaveLength(12));
    expect(result.current.isLoading).toBe(false);
  });

  it('a restored tab keeps its own age, so it still refreshes on a later return', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const t0 = Date.now();
      const { result, rerender } = renderHook(
        ({ filterType }: { filterType: 'all' | 'patrons' }) => useSnaps({ filterType }),
        { initialProps: { filterType: 'all' as 'all' | 'patrons' } },
      );
      await waitFor(() => expect(result.current.comments).toHaveLength(2));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      vi.setSystemTime(t0 + 10_000);
      rerender({ filterType: 'patrons' });
      await waitFor(() => expect(result.current.hasFetchedOnce).toBe(true));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      vi.setSystemTime(t0 + 14_000);
      rerender({ filterType: 'all' }); // fresh: restored, no fetch
      vi.setSystemTime(t0 + 16_000);
      rerender({ filterType: 'patrons' });
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      databaseCallMock.mockClear();
      vi.setSystemTime(t0 + 17_000);
      rerender({ filterType: 'all' }); // 17 s after its own fetch: stale
      await waitFor(() => expect(databaseCallMock).toHaveBeenCalledWith('get_discussions_by_author_before_date', expect.anything()));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a tab never opened still loads from scratch', async () => {
    const { result, rerender } = renderHook(
      ({ filterType }: { filterType: 'all' | 'following' }) => useSnaps({ filterType, username: 'viewer' }),
      { initialProps: { filterType: 'all' as 'all' | 'following' } },
    );
    await waitFor(() => expect(result.current.comments).toHaveLength(2));
    rerender({ filterType: 'following' });
    expect(result.current.comments).toEqual([]);
    expect(result.current.hasFetchedOnce).toBe(false);
  });

  it('keeps its posts while another source covers the tab (skip)', async () => {
    const { result, rerender } = renderHook(
      ({ skip }: { skip: boolean }) => useSnaps({ filterType: 'all', skip }),
      { initialProps: { skip: false } },
    );
    await waitFor(() => expect(result.current.comments).toHaveLength(2));
    rerender({ skip: true });
    expect(result.current.comments).toHaveLength(2);
  });
});

describe('useSnaps For You through the public route', () => {
  const page: PublicSnapPage = {
    comments: [reply('r1'), reply('r2')] as unknown as ExtendedComment[],
    hasMore: true,
    cursor: { permlink: 'container-9', date: '2026-08-29T00:00:00' },
  };

  function routeResponse(body: PublicSnapPage) {
    return { ok: true, status: 200, json: async () => body } as Response;
  }

  it('loads the guest For You page in one request and never walks Hive from the browser', async () => {
    global.fetch = vi.fn(async () => routeResponse(page));
    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));

    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['r1', 'r2']));
    expect((global.fetch as any).mock.calls).toEqual([['/api/feed/community']]);
    expect(databaseCallMock).not.toHaveBeenCalled();
    expect(result.current.hasMore).toBe(true);
  });

  it('pages on from the route cursor', async () => {
    global.fetch = vi.fn(async (url: any) => routeResponse(
      String(url).includes('permlink=container-9')
        ? { comments: [reply('r3')] as unknown as ExtendedComment[], hasMore: false, cursor: { permlink: 'container-10', date: '2026-08-28T00:00:00' } }
        : page,
    ));
    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    await waitFor(() => expect(result.current.comments).toHaveLength(2));
    await act(async () => { result.current.loadNextPage(); });
    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['r1', 'r2', 'r3']));
    const second = String((global.fetch as any).mock.calls[1][0]);
    expect(second).toContain('permlink=container-9');
    expect(second).toContain('date=2026-08-29T00%3A00%3A00');
    expect(result.current.hasMore).toBe(false);
  });

  it('falls back to the browser walk when the route fails', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) }) as Response);
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      if (method === 'get_discussions_by_author_before_date') return (args as string[])[1] === '' ? [container('c1')] : [];
      if (method === 'get_content_replies') return [reply('w1')];
      return [];
    });
    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['w1']));
  });

  it('uses the browser walk when the viewer has muted tags', async () => {
    // The route page carries tags only and no app, so it cannot honor every muted-tag rule.
    vi.resetModules();
    vi.doMock('@/hooks/useContentFilter', async () => {
      const { compileFilter } = await import('@snapie/content-filter');
      return { useContentFilter: () => ({ filter: compileFilter([{ kind: 'tag' as const, tag: 'nsfw' }]), key: 'nsfw' }) };
    });
    const { useSnaps: useSnapsMuted } = await import('./useSnaps');
    global.fetch = vi.fn(async () => routeResponse(page));
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      if (method === 'get_discussions_by_author_before_date') return (args as string[])[1] === '' ? [container('c1')] : [];
      if (method === 'get_content_replies') return [reply('w1')];
      return [];
    });
    const { result } = renderHook(() => useSnapsMuted({ filterType: 'community' }));
    await waitFor(() => expect(result.current.comments.map(c => c.permlink)).toEqual(['w1']));
    expect(global.fetch).not.toHaveBeenCalled();
    vi.doUnmock('@/hooks/useContentFilter');
  });

  it('a prefetched page is on screen at once and costs no second request', async () => {
    global.fetch = vi.fn(async () => routeResponse(page));
    await prefetchCommunityFeed();
    expect((global.fetch as any).mock.calls).toHaveLength(1);
    expect(getFeedCache(COMMUNITY_FEED_KEY)?.items).toHaveLength(2);

    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    // Painted from the effect pass itself: no empty list, no loading state.
    expect(result.current.comments.map(c => c.permlink)).toEqual(['r1', 'r2']);
    expect(result.current.hasFetchedOnce).toBe(true);
    expect(result.current.isLoading).toBe(false);
    await act(async () => {});
    expect((global.fetch as any).mock.calls).toHaveLength(1);
    // Paging resumes from the prefetched page's cursor.
    global.fetch = vi.fn(async () => routeResponse({ comments: [reply('r3')] as unknown as ExtendedComment[], hasMore: false, cursor: null }));
    await act(async () => { result.current.loadNextPage(); });
    expect(String((global.fetch as any).mock.calls[0][0])).toContain('permlink=container-9');
  });

  it('joins a prefetch that is still running', async () => {
    let release: (res: Response) => void = () => undefined;
    global.fetch = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    const pending = prefetchCommunityFeed();
    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    await act(async () => {});
    expect((global.fetch as any).mock.calls).toHaveLength(1);
    await act(async () => { release(routeResponse(page)); await pending; });
    await waitFor(() => expect(result.current.comments).toHaveLength(2));
    expect((global.fetch as any).mock.calls).toHaveLength(1);
  });

  it('an explicit refresh skips the fresh-page reuse', async () => {
    global.fetch = vi.fn(async () => routeResponse(page));
    const { result } = renderHook(() => useSnaps({ filterType: 'community' }));
    await waitFor(() => expect(result.current.comments).toHaveLength(2));
    await act(async () => { result.current.refresh(); });
    await waitFor(() => expect((global.fetch as any).mock.calls).toHaveLength(2));
    // Past the route's and the CDN's caches too, not only the browser's.
    expect((global.fetch as any).mock.calls[1]).toEqual(['/api/feed/community?fresh=1', { cache: 'no-store' }]);
  });
});
