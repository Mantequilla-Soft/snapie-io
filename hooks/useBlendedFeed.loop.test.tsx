// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useEffect } from 'react';
import { useBlendedFeed } from './useBlendedFeed';

vi.mock('@/hooks/useContentFilter', () => ({ useContentFilter: () => ({ filter: () => false, key: '' }) }));
vi.mock('@/lib/contentFilter/store', () => ({ contentFilterStore: { getState: () => ({ filter: () => false }) } }));
vi.mock('@/lib/hive/muted-accounts', () => ({
  mutedAccountsManager: { getMutedList: vi.fn(async () => new Set<string>()), subscribePersonalMute: () => () => {} },
}));
vi.mock('@/lib/hive/client-functions', () => ({ getPost: vi.fn() }));

// SnapList's post-fetch effect: with the sentinel in view (an empty list),
// it asks for the next page every time a fetch settles, then again 1.1s later.
function useFeedWithVisibleSentinel() {
  const feed = useBlendedFeed();
  useEffect(() => {
    if (feed.isLoading || !feed.hasMore) return;
    feed.loadNextPage();
    const retry = setTimeout(() => feed.loadNextPage(), 1100);
    return () => clearTimeout(retry);
  }, [feed.isLoading, feed.hasMore, feed.comments.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return feed;
}

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('useBlendedFeed with the sidecar down', () => {
  it('does not keep re-requesting /api/feed while it answers 502', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 502, json: async () => ({ items: [], hasMore: true, error: true }) }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useFeedWithVisibleSentinel());
    for (let ms = 0; ms < 60_000; ms += 100) {
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    }

    // Before the fix this was ~65 a minute and never stopped. Now: the first
    // fetch plus two backoff retries, each 1 request + 2 in-request retries.
    expect(fetchMock.mock.calls.length).toBe(9);
    expect(result.current.loadError).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.hasMore).toBe(true);

    for (let ms = 0; ms < 60_000; ms += 1000) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    }
    expect(fetchMock.mock.calls.length).toBe(9);
  });

  it('retry() tries again right away and recovers when the sidecar is back', async () => {
    let up = false;
    const fetchMock = vi.fn(async () => (up
      ? { ok: true, status: 200, json: async () => ({ items: [{ source: 'snap', author: 'a', permlink: 'p1', created: '2026-12-01T00:00:00', parentAuthor: 'peak.snaps', parentPermlink: 'c' }], hasMore: false }) }
      : { ok: false, status: 502, json: async () => ({ items: [], hasMore: true, error: true }) }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useFeedWithVisibleSentinel());
    for (let ms = 0; ms < 60_000; ms += 100) {
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    }
    expect(result.current.loadError).toBe(true);

    up = true;
    act(() => { result.current.retry(); });
    for (let ms = 0; ms < 2000; ms += 100) {
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    }
    expect(result.current.loadError).toBe(false);
    expect(result.current.comments.map(c => c.permlink)).toEqual(['p1']);
    expect(result.current.hasMore).toBe(false);
  });
});
