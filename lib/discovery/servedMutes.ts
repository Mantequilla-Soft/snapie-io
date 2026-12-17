import { mutedAccountsManager } from '@/lib/hive/muted-accounts';

/** Drops muted authors from a page about to be served. Applied on every
 *  request, not only when a pool is built: pools are served stale while they
 *  rebuild (swrCache.ts), and the resurrection sprinkle can be hours old, so
 *  the mutes baked in at build time may be out of date. Without a username
 *  this is the community-wide list; with one, getMutedList returns that
 *  viewer's personal mutes plus the community's. Both lists are cached by
 *  mutedAccountsManager, so this costs a Set lookup per item. */
export async function withoutMutedAuthors<T extends { author: string }>(items: T[], username?: string): Promise<T[]> {
    const muted = await mutedAccountsManager.getMutedList(username);
    if (muted.size === 0) return items;
    return items.filter(item => !muted.has(item.author.toLowerCase()));
}
