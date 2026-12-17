/** In-process stale-while-revalidate cache for the discovery pools.
 *
 *  The pools used to be "rebuild on the first request past the TTL, and make
 *  that request wait": a raw snap walk is ~12 s against real Hive, so one
 *  visitor every couple of minutes waited 15-20 s for For You. Here a value
 *  past its TTL is still served at once while a single rebuild runs in the
 *  background. A caller waits only when there is no value yet (first request
 *  after a deploy, unless warmed at boot) or the value is older than
 *  `maxStaleMs` (the server sat idle, so the pool is too old to show).
 *
 *  A failed build is not cached: the old value (if any) stays, and the next
 *  call tries again. The previous caches stored the rejected promise for the
 *  whole TTL, serving the error to everyone in the meantime. */

interface Slot<T> {
    value?: T;
    fetchedAt: number;
    refreshing?: Promise<T>;
}

export interface SwrCacheOptions {
    /** Process-wide name of this cache. Next compiles instrumentation and
     *  each route into its own bundle, each with its own copy of this module,
     *  so a plain module-level Map would give every route (and the boot
     *  warm-up) a separate, cold cache. Slots live on globalThis under this
     *  name instead, shared by every copy. Omit for a private cache (tests). */
    name?: string;
    /** Age after which a value is refreshed in the background. */
    ttlMs: number;
    /** Age after which a value is too old to serve; callers wait for a
     *  rebuild instead. Defaults to 6 hours: the pools rank a 48 h window,
     *  so a few-hours-old ranking shown while it refreshes beats making the
     *  first visitor after a quiet spell wait ~12 s. */
    maxStaleMs?: number;
    /** Clock, for tests. */
    now?: () => number;
}

export interface SwrCache<K, T> {
    /** The value for `key`: served at once when present and not past
     *  maxStaleMs (refreshing it in the background when past ttlMs),
     *  otherwise built and awaited. */
    get(key: K): Promise<T>;
    /** The value for `key` if one is held (refreshing it in the background
     *  when past ttlMs), else undefined after starting a build. Never waits:
     *  for data that should not hold up a response. */
    peek(key: K): T | undefined;
    /** Drop everything. For tests. */
    clear(): void;
}

function sharedSlots<T>(name: string): Map<string, Slot<T>> {
    const registry = globalThis as unknown as Record<symbol, Map<string, Slot<T>> | undefined>;
    const key = Symbol.for(`snapie.discovery.swr.${name}`);
    return (registry[key] ??= new Map<string, Slot<T>>());
}

const DEFAULT_MAX_STALE_MS = 6 * 60 * 60 * 1000;

export function createSwrCache<K, T>(
    build: (key: K) => Promise<T>,
    options: SwrCacheOptions,
    keyOf: (key: K) => string = key => String(key),
): SwrCache<K, T> {
    const slots = options.name ? sharedSlots<T>(options.name) : new Map<string, Slot<T>>();
    const maxStaleMs = options.maxStaleMs ?? DEFAULT_MAX_STALE_MS;
    const now = options.now ?? (() => Date.now());

    function refresh(key: K, slot: Slot<T>): Promise<T> {
        if (slot.refreshing) return slot.refreshing;
        const run = (async () => build(key))();
        slot.refreshing = run;
        run.then(
            value => {
                slot.value = value;
                slot.fetchedAt = now();
                slot.refreshing = undefined;
            },
            () => {
                slot.refreshing = undefined;
            },
        );
        return run;
    }

    function slotFor(id: string): Slot<T> {
        let slot = slots.get(id);
        if (!slot) {
            slot = { fetchedAt: 0 };
            slots.set(id, slot);
        }
        return slot;
    }

    return {
        get(key) {
            const id = keyOf(key);
            const slot = slotFor(id);
            if (slot.value !== undefined) {
                const age = now() - slot.fetchedAt;
                if (age < options.ttlMs) return Promise.resolve(slot.value);
                if (age < maxStaleMs) {
                    // Background refresh; its failure leaves the old value.
                    refresh(key, slot).catch(() => {});
                    return Promise.resolve(slot.value);
                }
            }
            return refresh(key, slot);
        },
        peek(key) {
            const id = keyOf(key);
            const slot = slotFor(id);
            if (slot.value === undefined || now() - slot.fetchedAt >= options.ttlMs) {
                refresh(key, slot).catch(() => {});
            }
            return slot.value;
        },
        clear() {
            slots.clear();
        },
    };
}
