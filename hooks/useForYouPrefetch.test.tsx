// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const prefetchCommunityMock = vi.hoisted(() => vi.fn(async () => undefined));
const prefetchDiscoveryMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
vi.mock('@/lib/feed/communityFeedClient', () => ({ prefetchCommunityFeed: prefetchCommunityMock }));
vi.mock('@/lib/feed/discoveryFeedClient', () => ({ prefetchDiscoveryFeed: prefetchDiscoveryMock }));

import { IDLE_FALLBACK_DELAY_MS, useForYouPrefetch, type ForYouPrefetchTarget } from './useForYouPrefetch';

const COMMUNITY: ForYouPrefetchTarget = { kind: 'community' };
const WARM: ForYouPrefetchTarget = { kind: 'discovery', endpoint: '/api/discovery/foryou-warm', extraQuery: 'tags=a' };

beforeEach(() => {
  prefetchCommunityMock.mockClear();
  prefetchDiscoveryMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as any).requestIdleCallback;
  delete (window as any).cancelIdleCallback;
});

describe('useForYouPrefetch', () => {
  it('waits for the idle callback once the visible tab is ready', () => {
    const idle: Array<() => void> = [];
    (window as any).requestIdleCallback = vi.fn((cb: () => void) => { idle.push(cb); return idle.length; });
    (window as any).cancelIdleCallback = vi.fn();

    const { rerender } = renderHook(({ ready }) => useForYouPrefetch(COMMUNITY, ready), { initialProps: { ready: false } });
    expect(idle).toHaveLength(0);

    rerender({ ready: true });
    expect(idle).toHaveLength(1);
    expect(prefetchCommunityMock).not.toHaveBeenCalled();
    idle[0]();
    expect(prefetchCommunityMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to a short timer where there is no requestIdleCallback', () => {
    vi.useFakeTimers();
    renderHook(() => useForYouPrefetch(WARM, true));
    expect(prefetchDiscoveryMock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(IDLE_FALLBACK_DELAY_MS);
    expect(prefetchDiscoveryMock).toHaveBeenCalledWith('/api/discovery/foryou-warm', 'tags=a');
  });

  it('cancels the idle task when the tab stops being ready', () => {
    const cancel = vi.fn();
    (window as any).requestIdleCallback = vi.fn(() => 7);
    (window as any).cancelIdleCallback = cancel;
    const { rerender } = renderHook(({ ready }) => useForYouPrefetch(COMMUNITY, ready), { initialProps: { ready: true } });
    rerender({ ready: false });
    expect(cancel).toHaveBeenCalledWith(7);
  });

  it('prefetches at once on hover or focus, even before the page is ready', () => {
    const { result } = renderHook(() => useForYouPrefetch(WARM, false));
    result.current();
    expect(prefetchDiscoveryMock).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a target', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useForYouPrefetch(null, true));
    result.current();
    vi.advanceTimersByTime(IDLE_FALLBACK_DELAY_MS * 2);
    expect(prefetchCommunityMock).not.toHaveBeenCalled();
    expect(prefetchDiscoveryMock).not.toHaveBeenCalled();
  });

  it('prefetches again when the tag set changes', () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(({ target }) => useForYouPrefetch(target, true), { initialProps: { target: WARM } });
    vi.advanceTimersByTime(IDLE_FALLBACK_DELAY_MS);
    rerender({ target: { ...WARM, extraQuery: 'tags=b' } });
    vi.advanceTimersByTime(IDLE_FALLBACK_DELAY_MS);
    expect(prefetchDiscoveryMock).toHaveBeenLastCalledWith('/api/discovery/foryou-warm', 'tags=b');
    expect(prefetchDiscoveryMock).toHaveBeenCalledTimes(2);
  });
});
