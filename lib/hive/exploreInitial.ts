import HiveClient from '@/lib/hive/hiveclient';
import { withTimeout } from '@/lib/utils/withTimeout';

export type ExploreTrendingTag = {
  name: string;
  comments: number;
  top_posts: number;
  total_payouts: string;
};

export type ExploreCommunity = ExploreTrendingTag & {
  title: string;
  about: string;
  subscribers: number;
};

export type ExploreInitial = {
  communities: ExploreCommunity[];
  tags: ExploreTrendingTag[];
};

const TAG_LIMIT = 30;
const LOOKUP_TIMEOUT_MS = 8000;
const COMMUNITY_TIMEOUT_MS = 4000;
/** Cap community detail fan-out so SSR stays inside Next's static window. */
const MAX_COMMUNITIES = 12;

type CommunityInfo = { title?: string; about?: string; subscribers?: number };

/** Trending tags + a bounded set of community cards for the explore first paint. */
export async function loadExploreInitial(): Promise<ExploreInitial> {
  try {
    const raw = (await withTimeout(
      HiveClient.database.call('get_trending_tags', ['', TAG_LIMIT]),
      LOOKUP_TIMEOUT_MS,
    )) as ExploreTrendingTag[];
    if (!Array.isArray(raw)) return { communities: [], tags: [] };

    const tags = raw.filter((t) => typeof t?.name === 'string' && t.name && !/^hive-\d+$/.test(t.name));
    const communityEntries = raw
      .filter((t) => typeof t?.name === 'string' && /^hive-\d+$/.test(t.name))
      .slice(0, MAX_COMMUNITIES);

    const resolved = await Promise.allSettled(
      communityEntries.map(async (t) => {
        const info = (await withTimeout(
          HiveClient.call('bridge', 'get_community', { name: t.name }),
          COMMUNITY_TIMEOUT_MS,
        ).catch(() => null)) as CommunityInfo | null;
        return {
          ...t,
          title: info?.title || t.name,
          about: info?.about || '',
          subscribers: info?.subscribers || 0,
        } satisfies ExploreCommunity;
      }),
    );

    const communities = resolved
      .filter((r): r is PromiseFulfilledResult<ExploreCommunity> => r.status === 'fulfilled')
      .map((r) => r.value);

    return { communities, tags };
  } catch {
    return { communities: [], tags: [] };
  }
}
