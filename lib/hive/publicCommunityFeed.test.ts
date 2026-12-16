import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchPublicCommunityPage,
  COMMUNITY_PAGE_MIN_SIZE,
  getFreshPublicCommunityPage,
  resetFreshCommunityPageForTests,
  FRESH_FIRST_PAGE_MIN_INTERVAL_MS,
} from './publicCommunityFeed';

const databaseCallMock = vi.fn();
const getMutedListMock = vi.fn(async (..._args: unknown[]) => new Set<string>());

vi.mock('@/lib/hive/hiveclient', () => ({
  default: { database: { call: (...args: unknown[]) => databaseCallMock(...args) } },
}));
vi.mock('@/lib/hive/muted-accounts', () => ({
  mutedAccountsManager: { getMutedList: (...args: unknown[]) => getMutedListMock(...args) },
}));

const TAG = 'testtag';

function container(permlink: string, created: string) {
  return { permlink, created, author: 'peak.snaps' };
}

function reply(author: string, permlink: string, tags: string[] = [TAG]) {
  return {
    author,
    permlink,
    created: '2026-08-29T00:00:00',
    body: 'hello',
    children: 0,
    parent_author: 'peak.snaps',
    parent_permlink: 'c1',
    title: '',
    json_metadata: JSON.stringify({ tags, app: 'snapie/1.0' }),
    active_votes: [{ voter: 'a' }, { voter: 'b' }],
    pending_payout_value: '0.000 HBD',
  };
}

beforeEach(() => {
  databaseCallMock.mockReset();
  getMutedListMock.mockReset();
  getMutedListMock.mockResolvedValue(new Set<string>());
  process.env.NEXT_PUBLIC_HIVE_COMMUNITY_TAG = TAG;
});

describe('fetchPublicCommunityPage', () => {
  it('asks for every container\'s replies in one parallel round', async () => {
    const started: string[] = [];
    const releases: Array<() => void> = [];
    databaseCallMock.mockImplementation((method: string, args: unknown[]) => {
      if (method === 'get_discussions_by_author_before_date') {
        return Promise.resolve((args as unknown[])[1] === ''
          ? [container('c1', '2026-08-29T03:00:00'), container('c2', '2026-08-29T02:00:00'), container('c3', '2026-08-29T01:00:00')]
          : []);
      }
      started.push((args as string[])[1]);
      return new Promise((resolve) => { releases.push(() => resolve([reply('alice', `r-${(args as string[])[1]}`)])); });
    });

    const pending = fetchPublicCommunityPage(null);
    await vi.waitFor(() => expect(started).toEqual(['c1', 'c2', 'c3']));
    // All three are in flight before any has answered.
    expect(releases).toHaveLength(3);
    releases.forEach(release => release());
    const page = await pending;

    expect(page.comments.map(c => c.permlink)).toEqual(['r-c1', 'r-c2', 'r-c3']);
    expect(page.cursor).toEqual({ permlink: 'c3', date: '2026-08-29T01:00:00' });
  });

  it('keeps only community-tagged snaps, drops community mutes, and sends card fields only', async () => {
    getMutedListMock.mockResolvedValue(new Set(['muteduser']));
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      if (method === 'get_discussions_by_author_before_date') {
        return (args as unknown[])[1] === '' ? [container('c1', '2026-08-29T03:00:00')] : [];
      }
      return [reply('alice', 'a'), reply('muteduser', 'm'), reply('bob', 'b', ['other']), reply('cara', 'c')];
    });

    const page = await fetchPublicCommunityPage(null);

    expect(page.comments.map(c => c.permlink)).toEqual(['a', 'c']);
    expect(page.hasMore).toBe(false);
    expect(page.comments[0]).toMatchObject({ voteCount: 2, json_metadata: JSON.stringify({ tags: [TAG] }) });
    expect(page.comments[0]).not.toHaveProperty('active_votes');
  });

  it('resumes after a cursor and passes it to Hive', async () => {
    databaseCallMock.mockResolvedValue([]);
    const page = await fetchPublicCommunityPage({ permlink: 'c9', date: '2026-08-28T00:00:00' });
    expect(databaseCallMock).toHaveBeenCalledWith('get_discussions_by_author_before_date', ['peak.snaps', 'c9', '2026-08-28T00:00:00', 3]);
    expect(page).toEqual({ comments: [], hasMore: false, cursor: { permlink: 'c9', date: '2026-08-28T00:00:00' } });
  });

  it('keeps walking until a page has enough snaps', async () => {
    let round = 0;
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      if (method === 'get_discussions_by_author_before_date') {
        round += 1;
        return round <= 2 ? [container(`c${round}`, `2026-08-29T0${round}:00:00`)] : [];
      }
      return Array.from({ length: 6 }, (_, i) => reply('alice', `${(args as string[])[1]}-${i}`));
    });
    const page = await fetchPublicCommunityPage(null);
    expect(page.comments.length).toBeGreaterThanOrEqual(COMMUNITY_PAGE_MIN_SIZE);
    expect(round).toBe(2);
    expect(page.hasMore).toBe(true);
  });
});

describe('getFreshPublicCommunityPage', () => {
  function headCalls() {
    return databaseCallMock.mock.calls.filter(call => call[0] === 'get_discussions_by_author_before_date').length;
  }

  beforeEach(() => {
    resetFreshCommunityPageForTests();
    databaseCallMock.mockImplementation(async (method: string, args: unknown[]) => {
      if (method === 'get_discussions_by_author_before_date') {
        return (args as unknown[])[1] === '' ? [container('c1', '2026-08-29T03:00:00')] : [];
      }
      return [reply('alice', 'r1')];
    });
  });

  it('shares one walk between refreshes a few seconds apart, and walks again after', async () => {
    const t0 = 1_000_000;
    await getFreshPublicCommunityPage(t0);
    await getFreshPublicCommunityPage(t0 + FRESH_FIRST_PAGE_MIN_INTERVAL_MS - 1);
    expect(headCalls()).toBe(2); // one walk: the head call, then the empty call that ends it
    await getFreshPublicCommunityPage(t0 + FRESH_FIRST_PAGE_MIN_INTERVAL_MS);
    expect(headCalls()).toBe(4);
  });

  it('does not share a failed walk', async () => {
    databaseCallMock.mockRejectedValueOnce(new Error('node down'));
    await expect(getFreshPublicCommunityPage(1_000_000)).rejects.toThrow('node down');
    const page = await getFreshPublicCommunityPage(1_000_001);
    expect(page.comments.map(c => c.permlink)).toEqual(['r1']);
  });
});
