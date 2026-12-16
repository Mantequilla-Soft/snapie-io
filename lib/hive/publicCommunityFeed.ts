import { unstable_cache } from 'next/cache';
import HiveClient from '@/lib/hive/hiveclient';
import { mutedAccountsManager } from '@/lib/hive/muted-accounts';
import type { ExtendedComment } from '@/hooks/useComments';
import { toSeedComment } from '@/lib/hive/publicSnapFeed';
import type { PublicSnapPage, SnapFeedCursor } from '@/lib/hive/publicSnapPage';

/**
 * One page of the public "For You" tab (useSnaps filter `community`) for a
 * visitor with no muted tags of their own.
 *
 * Same walk as hooks/useSnaps.ts, run next to the Hive node instead of in the
 * browser: three containers at a time, then every container's replies in one
 * parallel round, until a page has at least PAGE_MIN_SIZE snaps tagged for
 * the community or the scan cap is hit. Community mutes are applied here.
 * Personal mutes and muted tags stay in the browser, so the answer is the
 * same for every visitor and a CDN can keep it for a few seconds.
 *
 * Replies are reduced to the fields a card renders (see toSeedComment).
 */
const CONTAINER_AUTHOR = 'peak.snaps';
const CONTAINERS_PER_CALL = 3;
const MAX_CONTAINERS_PER_FETCH = 30;
export const COMMUNITY_PAGE_MIN_SIZE = 10;

interface Container {
  permlink: string;
  created: string;
}

function hasTag(comment: { json_metadata?: string }, tag: string): boolean {
  if (!comment.json_metadata) return false;
  try {
    const tags = JSON.parse(comment.json_metadata).tags;
    return Array.isArray(tags) && tags.includes(tag);
  } catch {
    return false;
  }
}

export async function fetchPublicCommunityPage(cursor: SnapFeedCursor | null): Promise<PublicSnapPage> {
  const tag = process.env.NEXT_PUBLIC_HIVE_COMMUNITY_TAG || '';
  const comments: ExtendedComment[] = [];
  let hasMore = true;
  let scanned = 0;
  let permlink = cursor?.permlink ?? '';
  let date = cursor?.date ?? new Date().toISOString();
  let next: SnapFeedCursor | null = cursor;

  const muted = await mutedAccountsManager.getMutedList(undefined);

  while (comments.length < COMMUNITY_PAGE_MIN_SIZE && hasMore && scanned < MAX_CONTAINERS_PER_FETCH) {
    const containers = await HiveClient.database.call('get_discussions_by_author_before_date', [
      CONTAINER_AUTHOR,
      permlink,
      date,
      CONTAINERS_PER_CALL,
    ]) as Container[];
    if (!containers.length) {
      hasMore = false;
      break;
    }
    scanned += containers.length;

    const replies = await Promise.all(
      containers.map((container) =>
        HiveClient.database.call('get_content_replies', [CONTAINER_AUTHOR, container.permlink]),
      ),
    ) as Array<Array<{ author: string; json_metadata?: string }>>;

    containers.forEach((container, index) => {
      for (const reply of replies[index]) {
        if (!hasTag(reply, tag) || muted.has(reply.author.toLowerCase())) continue;
        comments.push(toSeedComment(reply as Parameters<typeof toSeedComment>[0]));
      }
      permlink = container.permlink;
      date = container.created;
      next = { permlink, date };
    });
  }

  return { comments, hasMore, cursor: next };
}

const getCachedCommunityPage = unstable_cache(
  (permlink: string, date: string) => fetchPublicCommunityPage(permlink ? { permlink, date } : null),
  ['public-community-feed'],
  { revalidate: 30 },
);

/** The first page and each cursor page are cached for 30 s, shared by every visitor. */
export function getPublicCommunityPage(cursor: SnapFeedCursor | null): Promise<PublicSnapPage> {
  return getCachedCommunityPage(cursor?.permlink ?? '', cursor?.date ?? '');
}

/** How often one server instance walks a fresh first page for an explicit refresh. */
export const FRESH_FIRST_PAGE_MIN_INTERVAL_MS = 5_000;
let freshFirstPage: { at: number; page: Promise<PublicSnapPage> } | null = null;

/**
 * The first page walked now, past the 30 s cache, for a visitor who asked to
 * refresh. Every request in the same few seconds shares one walk, so the
 * route cannot be used to hammer the Hive node.
 */
export function getFreshPublicCommunityPage(now = Date.now()): Promise<PublicSnapPage> {
  if (freshFirstPage && now - freshFirstPage.at < FRESH_FIRST_PAGE_MIN_INTERVAL_MS) return freshFirstPage.page;
  const entry = { at: now, page: fetchPublicCommunityPage(null) };
  freshFirstPage = entry;
  // A failed walk is not shared: the next refresh tries again.
  entry.page.catch(() => { if (freshFirstPage === entry) freshFirstPage = null; });
  return entry.page;
}

/** Tests only. */
export function resetFreshCommunityPageForTests(): void {
  freshFirstPage = null;
}
