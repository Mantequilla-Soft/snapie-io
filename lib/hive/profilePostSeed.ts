import HiveClient from '@/lib/hive/hiveclient';
import { withTimeout } from '@/lib/utils/withTimeout';

/** Same page size as the profile Posts tab. */
export const PROFILE_POST_PAGE = 12;
const SEED_TIMEOUT_MS = 2500;

/**
 * First page of a profile's own posts for the initial HTML. The Posts tab
 * used to start empty and fill in from the browser.
 */
export async function loadProfilePostSeed(username: string): Promise<any[]> {
  try {
    const beforeDate = new Date().toISOString().split('.')[0];
    const posts = await withTimeout(
      HiveClient.database.call('get_discussions_by_author_before_date', [
        username,
        '',
        beforeDate,
        PROFILE_POST_PAGE,
      ]),
      SEED_TIMEOUT_MS,
    );
    return Array.isArray(posts) ? posts.slice(0, PROFILE_POST_PAGE) : [];
  } catch (error) {
    console.error('Profile post seed failed', error);
    return [];
  }
}
