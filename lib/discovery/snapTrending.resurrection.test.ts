import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ExtendedComment } from '@/hooks/useComments';

// Own file: the pools are module-level caches (see snapTrending.mutes.test.ts).
// The resurrection walk starts at the 48h window edge, the live walk at
// "now"; a resurrection walk that never answers must not hold up For You
// or Trending (it used to: every pool awaited it, ~30 s against real Hive).

const NOW = new Date('2026-07-08T10:00:00.000Z');
const CONTAINER = { author: 'peak.snaps', permlink: 'container-1', created: '2026-07-08T09:00:00' };
const REPLIES: Partial<ExtendedComment>[] = [
    { author: 'alice', permlink: 'r1', created: '2026-07-07T12:00:00', children: 5, json_metadata: JSON.stringify({ tags: ['hive-178315'] }) },
];

let liveCalls = 0;
vi.mock('@/lib/hive/hiveclient', () => ({
    default: {
        database: {
            call: vi.fn(async (method: string, params: unknown[]) => {
                if (method === 'get_discussions_by_author_before_date') {
                    const before = Date.parse(String(params[2]));
                    if (before < NOW.getTime() - 24 * 3600_000) return new Promise(() => {}); // resurrection: hangs
                    return liveCalls++ === 0 ? [CONTAINER] : [];
                }
                if (method === 'get_content_replies') return REPLIES;
                return [];
            }),
        },
    },
}));

vi.mock('@/lib/hive/muted-accounts', () => ({
    mutedAccountsManager: { getMutedList: async () => new Set<string>() },
}));

beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_HIVE_COMMUNITY_TAG', 'hive-178315');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
});

describe('discovery pools vs. a slow resurrection build', () => {
    it('returns For You and Trending without waiting for resurrection', async () => {
        const { fetchForYouSnapCandidates, fetchTrendingSnapCandidates } = await import('./snapTrending');
        const forYou = await fetchForYouSnapCandidates(10, 0);
        const trending = await fetchTrendingSnapCandidates(10, 0);
        expect(forYou.items.map(i => i.author)).toEqual(['alice']);
        expect(trending.items.map(i => i.author)).toEqual(['alice']);
    });

    it('peekResurrectionCandidates is [] while the first build runs', async () => {
        const { peekResurrectionCandidates } = await import('./contentResurrection');
        expect(peekResurrectionCandidates()).toEqual([]);
    });
});
