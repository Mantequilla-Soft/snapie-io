import { describe, it, expect, beforeEach } from 'vitest';
import {
  FEED_FRESH_MS,
  getFeedCache,
  isFeedCacheFresh,
  isFeedLoading,
  loadOnce,
  mergeFreshFirstPage,
  resetFeedCacheForTests,
  setFeedCache,
} from './feedCache';

const entry = (n: number, at = Date.now()) => ({ items: [{ permlink: `p${n}` }], hasMore: true, offset: n, cursor: null, fetchedAt: at });

beforeEach(() => resetFeedCacheForTests());

describe('feedCache', () => {
  it('stores by key and drops the oldest past 16 entries', () => {
    for (let i = 0; i < 17; i += 1) setFeedCache(`k${i}`, entry(i));
    expect(getFeedCache('k0')).toBeUndefined();
    expect(getFeedCache('k1')).toBeDefined();
    expect(getFeedCache('k16')?.offset).toBe(16);
  });

  it('writing a key again makes it the newest', () => {
    for (let i = 0; i < 16; i += 1) setFeedCache(`k${i}`, entry(i));
    setFeedCache('k0', entry(0));
    setFeedCache('k16', entry(16));
    expect(getFeedCache('k0')).toBeDefined();
    expect(getFeedCache('k1')).toBeUndefined();
  });

  it('calls an entry fresh only inside FEED_FRESH_MS', () => {
    const now = 1_000_000;
    expect(isFeedCacheFresh(undefined, now)).toBe(false);
    expect(isFeedCacheFresh(entry(1, now - FEED_FRESH_MS + 1), now)).toBe(true);
    expect(isFeedCacheFresh(entry(1, now - FEED_FRESH_MS), now)).toBe(false);
  });

  it('runs one request per key at a time and frees the key when it ends', async () => {
    let calls = 0;
    let finish: (value: string) => void = () => undefined;
    const load = () => { calls += 1; return new Promise<string>((resolve) => { finish = resolve; }); };
    const a = loadOnce('k', load);
    const b = loadOnce('k', load);
    expect(isFeedLoading('k')).toBe(true);
    finish('done');
    await expect(Promise.all([a, b])).resolves.toEqual(['done', 'done']);
    expect(calls).toBe(1);
    expect(isFeedLoading('k')).toBe(false);
    await loadOnce('k', async () => 'again');
    expect(isFeedLoading('k')).toBe(false);
  });

  it('frees the key when the request fails', async () => {
    await expect(loadOnce('k', async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(isFeedLoading('k')).toBe(false);
  });

  it('puts a fresh first page on top and keeps the posts already scrolled to', () => {
    const merged = mergeFreshFirstPage(
      [{ author: 'u', permlink: 'a' }, { author: 'u', permlink: 'b' }, { author: 'u', permlink: 'c' }],
      [{ author: 'u', permlink: 'n' }, { author: 'u', permlink: 'b' }],
    );
    expect(merged.replaced).toBe(false);
    expect(merged.items.map(i => i.permlink)).toEqual(['n', 'b', 'a', 'c']);
    expect(mergeFreshFirstPage([], [{ author: 'u', permlink: 'x' }]).items.map(i => i.permlink)).toEqual(['x']);
  });

  it('replaces the list when the fresh page does not meet it, so no posts are hidden between them', () => {
    const merged = mergeFreshFirstPage(
      [{ author: 'u', permlink: 'a' }, { author: 'u', permlink: 'b' }],
      [{ author: 'u', permlink: 'n1' }, { author: 'u', permlink: 'n2' }],
    );
    expect(merged.replaced).toBe(true);
    expect(merged.items.map(i => i.permlink)).toEqual(['n1', 'n2']);
  });

  it('tells posts apart by author as well as permlink', () => {
    const merged = mergeFreshFirstPage(
      [{ author: 'alice', permlink: 'p' }, { author: 'alice', permlink: 'q' }],
      [{ author: 'bob', permlink: 'p' }],
    );
    // bob/p is not alice/p: no overlap, so the list starts over from the new page.
    expect(merged.replaced).toBe(true);
    expect(merged.items.map(i => `${i.author}/${i.permlink}`)).toEqual(['bob/p']);
  });

  it('keeps the list when the fresh page is empty', () => {
    const merged = mergeFreshFirstPage([{ author: 'u', permlink: 'a' }], []);
    expect(merged.replaced).toBe(false);
    expect(merged.items.map(i => i.permlink)).toEqual(['a']);
  });
});
