import { beforeEach, describe, expect, it, vi } from 'vitest';

const getLeaderboard = vi.fn();

vi.mock('@/lib/points/config', () => ({
  POINTS_FEATURE_FLAG: true,
  LEADERBOARD_TOP_N: 100,
}));

vi.mock('@/lib/points/awardService', () => ({
  getLeaderboard: (...args: unknown[]) => getLeaderboard(...args),
}));

import { loadLeaderboardInitial } from './leaderboardInitial';

beforeEach(() => {
  getLeaderboard.mockReset();
});

describe('loadLeaderboardInitial', () => {
  it('returns the top page of earners', async () => {
    getLeaderboard.mockResolvedValue({
      entries: [{ rank: 1, username: 'alice', lifetimeEarned: 10, balance: 5 }],
      hasMore: false,
    });

    await expect(loadLeaderboardInitial()).resolves.toEqual([
      { rank: 1, username: 'alice', lifetimeEarned: 10, balance: 5 },
    ]);
    expect(getLeaderboard).toHaveBeenCalledWith(100, 0);
  });

  it('returns an empty list when the board lookup fails', async () => {
    getLeaderboard.mockRejectedValue(new Error('mongo down'));
    await expect(loadLeaderboardInitial()).resolves.toEqual([]);
  });
});
