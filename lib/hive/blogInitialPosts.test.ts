import { describe, expect, it, vi, beforeEach } from 'vitest';

const call = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hive/hiveclient', () => ({
  default: { call },
}));

import { loadBlogInitialPosts } from './blogInitialPosts';

beforeEach(() => {
  call.mockReset();
});

describe('loadBlogInitialPosts', () => {
  it('keeps top-level posts and cursors the last raw row', async () => {
    call.mockResolvedValue([
      { author: 'alice', permlink: 'one', parent_author: '', body: 'a' },
      { author: 'bob', permlink: 'reply', parent_author: 'alice', body: 'b' },
      { author: 'cara', permlink: 'two', parent_author: '', body: 'c' },
    ]);

    const feed = await loadBlogInitialPosts('hive-167980');

    expect(call).toHaveBeenCalledWith('bridge', 'get_ranked_posts', expect.objectContaining({
      sort: 'created',
      tag: 'hive-167980',
      limit: 20,
    }));
    expect(feed.posts.map((post) => post.permlink)).toEqual(['one', 'two']);
    expect(feed.cursor).toEqual({ author: 'cara', permlink: 'two' });
    expect(feed.hasMore).toBe(false);
  });

  it('returns an empty seed when the node fails', async () => {
    call.mockRejectedValue(new Error('down'));
    await expect(loadBlogInitialPosts('')).resolves.toEqual({
      posts: [],
      hasMore: false,
      cursor: null,
    });
  });
});
