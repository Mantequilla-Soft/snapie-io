import type { Discussion } from '@hiveio/dhive';
import HiveClient from '@/lib/hive/hiveclient';
import { withTimeout } from '@/lib/utils/withTimeout';
import type { BlogSeedCursor } from '@/lib/blog/cardImages';

const BLOG_SEED_TIMEOUT_MS = 2500;
const BLOG_SEED_LIMIT = 20;

export interface BlogInitialFeed {
  posts: Discussion[];
  hasMore: boolean;
  /** Last raw row. Null when the call failed or returned nothing. */
  cursor: BlogSeedCursor | null;
}

const EMPTY: BlogInitialFeed = { posts: [], hasMore: false, cursor: null };

function isDiscussion(value: unknown): value is Discussion {
  if (!value || typeof value !== 'object') return false;
  const post = value as Discussion;
  return typeof post.author === 'string' && typeof post.permlink === 'string' && post.author.length > 0 && post.permlink.length > 0;
}

/**
 * First page of the logged-out blog: community tag, newest first.
 * Same call the client makes for the Snapie tab. A slow node returns an
 * empty seed and the client fetch stays in place.
 */
export async function loadBlogInitialPosts(tag: string): Promise<BlogInitialFeed> {
  try {
    const raw = await withTimeout(
      HiveClient.call('bridge', 'get_ranked_posts', {
        sort: 'created',
        tag: tag || '',
        observer: '',
        limit: BLOG_SEED_LIMIT,
        start_author: '',
        start_permlink: '',
      }),
      BLOG_SEED_TIMEOUT_MS,
      'blog initial posts',
    );
    if (!Array.isArray(raw)) return EMPTY;
    const rows = raw.filter(isDiscussion);
    const last = rows[rows.length - 1];
    return {
      posts: rows.filter((post) => !post.parent_author),
      hasMore: rows.length >= BLOG_SEED_LIMIT,
      cursor: last ? { author: last.author, permlink: last.permlink } : null,
    };
  } catch {
    return EMPTY;
  }
}
