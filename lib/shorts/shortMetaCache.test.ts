import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SHORT_META_CACHE_MAX_ENTRIES,
  SHORT_META_TTL_MS,
  getShortMetaCache,
  resetShortMetaCacheForTests,
  setShortMetaCache,
  shortMetaCacheSizeForTests,
  type ShortMetaCached,
} from './shortMetaCache';

function sample(title: string): ShortMetaCached {
  return {
    author: 'alice',
    hivePermlink: 'hello',
    videoPermlink: 'hello',
    thumbnailUrl: '',
    title,
    stats: { likes: 0, comments: 0, payout: '0.00' },
  };
}

afterEach(() => {
  vi.useRealTimers();
  resetShortMetaCacheForTests();
});

describe('short-meta cache', () => {
  it('returns a fresh hit and misses after the TTL', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    setShortMetaCache('alice/hello', sample('Hello'));
    expect(getShortMetaCache('alice/hello')?.title).toBe('Hello');
    vi.setSystemTime(SHORT_META_TTL_MS - 1);
    expect(getShortMetaCache('alice/hello')?.title).toBe('Hello');
    vi.setSystemTime(SHORT_META_TTL_MS);
    expect(getShortMetaCache('alice/hello')).toBeUndefined();
  });

  it('prunes expired entries when another key is written', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    setShortMetaCache('a/one', sample('one'));
    setShortMetaCache('b/two', sample('two'));
    expect(shortMetaCacheSizeForTests()).toBe(2);
    vi.setSystemTime(SHORT_META_TTL_MS);
    setShortMetaCache('c/three', sample('three'));
    expect(shortMetaCacheSizeForTests()).toBe(1);
    expect(getShortMetaCache('a/one')).toBeUndefined();
    expect(getShortMetaCache('c/three')?.title).toBe('three');
  });

  it('never grows past the entry cap', () => {
    for (let i = 0; i < SHORT_META_CACHE_MAX_ENTRIES + 25; i += 1) {
      setShortMetaCache(`author/${i}`, sample(String(i)));
    }
    expect(shortMetaCacheSizeForTests()).toBe(SHORT_META_CACHE_MAX_ENTRIES);
  });
});
