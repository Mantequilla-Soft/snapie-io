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
      { author: 'alice', permlink: 'hello', created: '2026-01-01T00:00:00' },
    ]);
    expect(databaseCall).toHaveBeenCalledWith(
      'get_discussions_by_author_before_date',
      ['alice', '', expect.any(String), PROFILE_POST_PAGE],
    );
  });

  it('returns an empty list when Hive is down', async () => {
    databaseCall.mockRejectedValue(new Error('down'));
    await expect(loadProfilePostSeed('alice')).resolves.toEqual([]);
  });
});
