'use client';
import { useCallback, useEffect, useRef } from 'react';
import { prefetchCommunityFeed } from '@/lib/feed/communityFeedClient';
import { prefetchDiscoveryFeed } from '@/lib/feed/discoveryFeedClient';

/** What the For You tab will load. */
export type ForYouPrefetchTarget =
  | { kind: 'community' }
  | { kind: 'discovery'; endpoint: string; extraQuery?: string };

/** Longest the browser may sit on the idle callback before it runs anyway. */
export const IDLE_PREFETCH_TIMEOUT_MS = 3000;
/** Where `requestIdleCallback` does not exist (Safari). */
export const IDLE_FALLBACK_DELAY_MS = 500;

export function prefetchForYou(target: ForYouPrefetchTarget): Promise<void> {
  return target.kind === 'community'
    ? prefetchCommunityFeed()
    : prefetchDiscoveryFeed(target.endpoint, target.extraQuery);
}

/** Run `task` when the browser is idle. Returns a cancel function. */
export function scheduleIdle(task: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => task(), { timeout: IDLE_PREFETCH_TIMEOUT_MS });
    return () => window.cancelIdleCallback?.(id);
  }
  const id = setTimeout(task, IDLE_FALLBACK_DELAY_MS);
  return () => clearTimeout(id);
}

/**
 * Warm the For You tab. Once `ready` (the tab on screen has its posts), it
 * is fetched when the browser is idle; `prefetchNow` does it on hover or
 * focus of the tab. A tab with a fresh page or a request running is skipped,
 * so calling this often costs nothing.
 */
export function useForYouPrefetch(target: ForYouPrefetchTarget | null, ready: boolean) {
  const targetRef = useRef(target);
  targetRef.current = target;
  const kind = target?.kind ?? 'none';
  const endpoint = target?.kind === 'discovery' ? target.endpoint : '';
  const extraQuery = target?.kind === 'discovery' ? target.extraQuery ?? '' : '';

  useEffect(() => {
    if (!ready || !targetRef.current) return undefined;
    return scheduleIdle(() => {
      if (targetRef.current) void prefetchForYou(targetRef.current);
    });
  }, [ready, kind, endpoint, extraQuery]);

  return useCallback(() => {
    if (targetRef.current) void prefetchForYou(targetRef.current);
  }, []);
}
