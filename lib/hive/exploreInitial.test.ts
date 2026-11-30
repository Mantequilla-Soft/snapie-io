import { beforeEach, describe, expect, it, vi } from 'vitest';

const databaseCall = vi.fn();
const call = vi.fn();

vi.mock('@/lib/hive/hiveclient', () => ({
  default: {
    database: { call: (...args: unknown[]) => databaseCall(...args) },
    call: (...args: unknown[]) => call(...args),
  },
}));

import { loadExploreInitial } from './exploreInitial';

beforeEach(() => {
  databaseCall.mockReset();
  call.mockReset();
});

describe('loadExploreInitial', () => {
  it('splits trending tags and resolves a bounded set of communities', async () => {
    databaseCall.mockResolvedValue([
      { name: 'hive-100', comments: 1, top_posts: 2, total_payouts: '1' },
      { name: 'photography', comments: 3, top_posts: 4, total_payouts: '2' },
    ]);
    call.mockResolvedValue({ title: 'Hive 100', about: 'hello', subscribers: 9 });

    const initial = await loadExploreInitial();

    expect(initial.tags.map((t) => t.name)).toEqual(['photography']);
    expect(initial.communities).toEqual([
      {
        name: 'hive-100',
        comments: 1,
        top_posts: 2,
        total_payouts: '1',
        title: 'Hive 100',
        about: 'hello',
        subscribers: 9,
      },
    ]);
    expect(call).toHaveBeenCalledWith('bridge', 'get_community', { name: 'hive-100' });
  });

  it('returns empty lists when Hive is down', async () => {
    databaseCall.mockRejectedValue(new Error('down'));
    await expect(loadExploreInitial()).resolves.toEqual({ communities: [], tags: [] });
  });
});
