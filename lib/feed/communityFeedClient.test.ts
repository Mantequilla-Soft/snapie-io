import { describe, it, expect, vi, beforeEach } from 'vitest';
import { COMMUNITY_FEED_KEY, fetchCommunityPage } from './communityFeedClient';
import { getFeedCache, resetFeedCacheForTests } from './feedCache';

function page(permlink: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ comments: [{ author: 'a', permlink }], hasMore: true, cursor: null }),
  } as Response;
}

beforeEach(() => { resetFeedCacheForTests(); });

describe('fetchCommunityPage', () => {
  it('does not let an older request overwrite the page a forced refresh cached', async () => {
    let releaseOld: (res: Response) => void = () => undefined;
    global.fetch = vi.fn((url: unknown) => (String(url).includes('fresh=1')
      ? Promise.resolve(page('newer'))
      : new Promise<Response>((resolve) => { releaseOld = resolve; }))) as typeof fetch;

    const ordinary = fetchCommunityPage(null);
    await fetchCommunityPage(null, { force: true });
    expect(getFeedCache<{ permlink: string }>(COMMUNITY_FEED_KEY)?.items[0].permlink).toBe('newer');

    releaseOld(page('older'));
    // The slow caller still gets its own answer...
    expect((await ordinary).comments[0].permlink).toBe('older');
    // ...but the shared cache keeps the newer page.
    expect(getFeedCache<{ permlink: string }>(COMMUNITY_FEED_KEY)?.items[0].permlink).toBe('newer');
  });
});
