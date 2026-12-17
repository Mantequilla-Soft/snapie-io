import { describe, it, expect, vi } from 'vitest';
import { createSwrCache } from './swrCache';

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

function setup(ttlMs = 1000, maxStaleMs = 10_000) {
    let clock = 0;
    const builds: ReturnType<typeof deferred<string>>[] = [];
    const build = vi.fn(() => {
        const d = deferred<string>();
        builds.push(d);
        return d.promise;
    });
    const cache = createSwrCache<string, string>(build, { ttlMs, maxStaleMs, now: () => clock });
    return { cache, build, builds, advance: (ms: number) => { clock += ms; } };
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe('createSwrCache', () => {
    it('waits for the first build and shares it between concurrent callers', async () => {
        const { cache, build, builds } = setup();
        const a = cache.get('k');
        const b = cache.get('k');
        expect(build).toHaveBeenCalledTimes(1);
        builds[0].resolve('v1');
        expect(await a).toBe('v1');
        expect(await b).toBe('v1');
    });

    it('serves a fresh value without rebuilding', async () => {
        const { cache, build, builds, advance } = setup();
        const first = cache.get('k');
        builds[0].resolve('v1');
        await first;
        advance(999);
        expect(await cache.get('k')).toBe('v1');
        expect(build).toHaveBeenCalledTimes(1);
    });

    it('serves a stale value at once and rebuilds once in the background', async () => {
        const { cache, build, builds, advance } = setup();
        const first = cache.get('k');
        builds[0].resolve('v1');
        await first;
        advance(1500);
        expect(await cache.get('k')).toBe('v1');
        expect(await cache.get('k')).toBe('v1');
        expect(build).toHaveBeenCalledTimes(2);
        builds[1].resolve('v2');
        await flush();
        expect(await cache.get('k')).toBe('v2');
    });

    it('waits for a rebuild when the value is past maxStale', async () => {
        const { cache, builds, advance } = setup();
        const first = cache.get('k');
        builds[0].resolve('v1');
        await first;
        advance(20_000);
        const next = cache.get('k');
        let settled = false;
        void next.then(() => { settled = true; });
        await flush();
        expect(settled).toBe(false);
        builds[1].resolve('v2');
        expect(await next).toBe('v2');
    });

    it('keeps the old value when a background rebuild fails, and retries later', async () => {
        const { cache, build, builds, advance } = setup();
        const first = cache.get('k');
        builds[0].resolve('v1');
        await first;
        advance(1500);
        expect(await cache.get('k')).toBe('v1');
        builds[1].reject(new Error('hive down'));
        await flush();
        expect(await cache.get('k')).toBe('v1');
        expect(build).toHaveBeenCalledTimes(3);
    });

    it('does not cache a failed first build', async () => {
        const { cache, build, builds } = setup();
        const first = cache.get('k');
        builds[0].reject(new Error('hive down'));
        await expect(first).rejects.toThrow('hive down');
        const second = cache.get('k');
        expect(build).toHaveBeenCalledTimes(2);
        builds[1].resolve('v1');
        expect(await second).toBe('v1');
    });

    it('peek never waits: undefined while building, then the value', async () => {
        const { cache, build, builds } = setup();
        expect(cache.peek('k')).toBeUndefined();
        expect(cache.peek('k')).toBeUndefined();
        expect(build).toHaveBeenCalledTimes(1);
        builds[0].resolve('v1');
        await flush();
        expect(cache.peek('k')).toBe('v1');
    });

    it('keys slots by keyOf', async () => {
        const clock = 0;
        const build = vi.fn(async (tags: string[]) => tags.join('+'));
        const cache = createSwrCache<string[], string>(build, { ttlMs: 1000, now: () => clock }, t => [...t].sort().join(','));
        expect(await cache.get(['b', 'a'])).toBe('b+a');
        expect(await cache.get(['a', 'b'])).toBe('b+a');
        expect(build).toHaveBeenCalledTimes(1);
    });
});
