import { createBoundedTtlCache } from '@/lib/http/boundedTtlCache';

/** Short-meta responses stay fresh for 10 minutes. */
export const SHORT_META_TTL_MS = 10 * 60 * 1000;
/** Cap live keys so a scan of unique `v` params cannot grow without bound. */
export const SHORT_META_CACHE_MAX_ENTRIES = 500;

export type ShortMetaCached = {
    author: string;
    hivePermlink: string;
    videoPermlink: string;
    thumbnailUrl: string;
    title: string;
    stats: { likes: number; comments: number; payout: string };
};

let cache = createBoundedTtlCache<ShortMetaCached>({
    ttlMs: SHORT_META_TTL_MS,
    maxEntries: SHORT_META_CACHE_MAX_ENTRIES,
});

export function getShortMetaCache(key: string): ShortMetaCached | undefined {
    return cache.get(key);
}

export function setShortMetaCache(key: string, data: ShortMetaCached): void {
    cache.set(key, data);
}

/** Tests only. */
export function shortMetaCacheSizeForTests(): number {
    return cache.size;
}

/** Tests only. */
export function resetShortMetaCacheForTests(): void {
    cache = createBoundedTtlCache<ShortMetaCached>({
        ttlMs: SHORT_META_TTL_MS,
        maxEntries: SHORT_META_CACHE_MAX_ENTRIES,
    });
}
