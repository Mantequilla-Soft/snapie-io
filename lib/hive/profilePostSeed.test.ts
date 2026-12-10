import { beforeEach, describe, expect, it, vi } from 'vitest';

const databaseCall = vi.fn();

vi.mock('@/lib/hive/hiveclient', () => ({
  default: {
    database: { call: (...args: unknown[]) => databaseCall(...args) },
  },
}));

import { loadProfilePostSeed, PROFILE_POST_PAGE } from './profilePostSeed';

beforeEach(() => {
  databaseCall.mockReset();
});

describe('loadProfilePostSeed', () => {
  it('returns the first page of the author blog', async () => {
    databaseCall.mockResolvedValue([
      { author: 'alice', permlink: 'hello', created: '2026-01-01T00:00:00' },
    ]);

    await expect(loadProfilePostSeed('alice')).resolves.toEqual([
      { author: 'alice', permlink: 'hello', created: '2026-01-01T00:00:00', active_votes: [] },
    ]);
    expect(databaseCall).toHaveBeenCalledWith(
      'get_discussions_by_author_before_date',
      ['alice', '', expect.any(String), PROFILE_POST_PAGE],
    );
  });

  it('keeps only voter names from active_votes and drops replies', async () => {
    databaseCall.mockResolvedValue([
      {
        author: 'alice',
        permlink: 'hello',
        replies: [],
        active_votes: [{ voter: 'bob', rshares: 123, percent: 10000, reputation: 70, time: '2026-01-01T00:00:00' }],
      },
    ]);

    const [post] = await loadProfilePostSeed('alice');
    expect(post.active_votes).toEqual([{ voter: 'bob' }]);
    expect(post).not.toHaveProperty('replies');
    expect(post.permlink).toBe('hello');
  });

  it('returns an empty list when Hive is down', async () => {
    databaseCall.mockRejectedValue(new Error('down'));
    await expect(loadProfilePostSeed('alice')).resolves.toEqual([]);
  });
});
