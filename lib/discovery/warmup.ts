import { DISCOVERY_FEATURE_FLAG } from './config';
import { fetchForYouSnapCandidates, fetchTrendingSnapCandidates } from './snapTrending';
import { fetchResurrectionCandidates } from './contentResurrection';
import { getRawPostPool } from './postInterestPool';

/** Builds the shared discovery pools once at server start. The caches live in
 *  process memory, so every deploy (pm2 restart) empties them; without this
 *  the first visitor after a deploy waits for the whole raw snap walk
 *  (~12 s against real Hive). After this, swrCache keeps them fresh behind
 *  requests. Fire-and-forget: a failure here only means the first request
 *  builds the pool, as before. Per-interest pools are not warmed: their keys
 *  depend on what each visitor picked. */
export function warmDiscoveryPools(log: (message: string) => void = console.log): Promise<void> {
    if (!DISCOVERY_FEATURE_FLAG || process.env.SNAPIE_WARM_DISCOVERY === '0') return Promise.resolve();
    const started = Date.now();
    const elapsed = () => `${Date.now() - started} ms`;

    const snapPools = Promise.all([
        fetchForYouSnapCandidates(1),
        fetchTrendingSnapCandidates(1),
    ]).then(() => log(`[discovery] snap pools warm in ${elapsed()}`));
    const postPool = getRawPostPool().then(() => log(`[discovery] post pool warm in ${elapsed()}`));
    // The resurrection build is slow and only feeds a sprinkle; the snap
    // pools above don't wait for it and pick it up on their next refresh.
    const resurrection = fetchResurrectionCandidates()
        .then(() => log(`[discovery] resurrection pool warm in ${elapsed()}`));

    return Promise.allSettled([snapPools, postPool, resurrection]).then(results => {
        for (const result of results) {
            if (result.status === 'rejected') log(`[discovery] warm-up failed: ${String(result.reason)}`);
        }
    });
}
