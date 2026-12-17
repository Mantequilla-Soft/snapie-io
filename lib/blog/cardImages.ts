import { extractMarkdownImages } from '@/lib/images/markdownImages';

/** Cursor for the next `get_ranked_posts` page. The last raw API row, not
 *  the last row after the top-level filter. Hive repeats this post. */
export interface BlogSeedCursor {
  author: string;
  permlink: string;
}

/**
 * The tab whose data the blog list actually fetches. "For You" with no
 * interests picked shows the Snapie tab's own feed (community, `created`),
 * so it counts as `snapie`: switching between the two, or a logged-in
 * viewer landing on For You by default, keeps the posts already on screen.
 */
export function blogEffectiveSource(feedSource: string, interestTags: readonly string[]): string {
  return feedSource === 'foryou' && interestTags.length === 0 ? 'snapie' : feedSource;
}

/**
 * Identity of what the blog list is showing. The list wipes and refetches
 * only when this changes, not on every settings or auth update: the viewer
 * only matters to Following, and interest tags only to a warm For You.
 */
export function blogFeedKey(input: {
  feedSource: string;
  interestTags: readonly string[];
  viewer?: string | null;
}): string {
  const source = blogEffectiveSource(input.feedSource, input.interestTags);
  if (source === 'foryou') return `foryou:${input.interestTags.join(',')}`;
  if (source === 'following') return `following:${input.viewer ?? ''}`;
  return source;
}

/** Which viewer the blog list's posts were loaded for. */
export interface BlogViewerEpoch {
  viewer: string | null;
  epoch: number;
}

/**
 * Bumps `epoch` when the viewer changes from one known account to another
 * account or to logged out. Posts are stored already filtered by the
 * viewer's personal mutes (in the page, and for warm For You on the server
 * too), so they describe that viewer only and must be reloaded then. The
 * first resolution after load (no viewer → a viewer) does not bump it: the
 * seed is the logged-out page, and keeping it is what keeps first load fast.
 */
export function nextBlogViewerEpoch(prev: BlogViewerEpoch, viewer: string | null | undefined): BlogViewerEpoch {
  const next = viewer || null;
  if (next === prev.viewer) return prev;
  return { viewer: next, epoch: prev.viewer === null ? prev.epoch : prev.epoch + 1 };
}

/**
 * True when the server seed is the page the client is about to show, so
 * the mount effect must not wipe it and refetch page 1.
 * The seed is the logged-out default: Snapie tab, `created`, no search.
 */
export function shouldKeepBlogSeed(input: {
  seedCount: number;
  feedSource: string;
  query: string;
  activeSearchTerm: string;
}): boolean {
  return input.seedCount > 0
    && input.feedSource === 'snapie'
    && input.query === 'created'
    && input.activeSearchTerm.trim() === '';
}

export function parseBlogMetadata(jsonMetadata: unknown): { image?: unknown } {
  if (typeof jsonMetadata === 'object' && jsonMetadata !== null) {
    return jsonMetadata as { image?: unknown };
  }
  if (typeof jsonMetadata !== 'string' || !jsonMetadata) return {};
  try {
    return JSON.parse(jsonMetadata) as { image?: unknown };
  } catch {
    return {};
  }
}

function imagesFromBody(rawBody: unknown): string[] {
  if (typeof rawBody !== 'string' || !rawBody) return [];
  const markdownImages = extractMarkdownImages(rawBody)
    .map((img) => img.url)
    .filter((url) => /^https?:\/\//i.test(url));
  const htmlImages = Array.from(rawBody.matchAll(/<img\s+[^>]*src=["']([^"']*)["'][^>]*>/gi))
    .map((match) => match[1]);
  return [...markdownImages, ...htmlImages];
}

/** First photo in a blog page. Earlier cards are often text, and that
 *  later photo is the one Lighthouse records as LCP. */
export function firstBlogCardImage(posts: Array<{ body?: unknown; json_metadata?: unknown }>): string | undefined {
  for (const post of posts) {
    const url = blogCardImageUrls(post.body, parseBlogMetadata(post.json_metadata))[0];
    if (url) return url;
  }
  return undefined;
}

/** First paint of a blog card. Body images win; `json_metadata.image` is
 *  the fallback Hive stores when the body has no markdown image. */
export function blogCardImageUrls(rawBody: unknown, metadata: { image?: unknown } | null | undefined): string[] {
  const fromBody = imagesFromBody(rawBody);
  if (fromBody.length > 0) return fromBody;
  return Array.isArray(metadata?.image)
    ? metadata.image.filter((url: unknown): url is string => typeof url === 'string' && url.length > 0)
    : [];
}
