/**
 * The last post list the sitemap got from Hive, kept for the life of the
 * server process. A failed or empty lookup reuses it, so one slow node does
 * not drop every post URL until the next hourly sitemap rebuild.
 *
 * Lives outside app/sitemap.ts because Next only allows its own exports from
 * a metadata route file.
 */
export type SitemapPostPath = { path: string; lastModified?: Date }

let lastGood: SitemapPostPath[] = []

/** Remember a non-empty fresh list and return it; on an empty one, return the last good list. */
export function withRememberedPosts(fresh: SitemapPostPath[]): SitemapPostPath[] {
  if (fresh.length > 0) {
    lastGood = fresh
    return fresh
  }
  return lastGood
}

/** Test hook: forget the remembered list. */
export function resetSitemapPostCache(): void {
  lastGood = []
}
