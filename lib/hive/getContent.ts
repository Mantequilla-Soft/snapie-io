import HiveClient from '@/lib/hive/hiveclient';

function isMissingPost(err: unknown): boolean {
  return /does not exist/i.test((err as { jse_info?: { extension?: { assertion_expression?: string } } })?.jse_info?.extension?.assertion_expression ?? '');
}

/** `get_content`, or null when the post does not exist. Older nodes answer a
 *  missing post with an empty stub (author ''); current ones throw an
 *  "Post … does not exist" assert exception. Any other error is rethrown. */
export async function getContentOrNull<T extends { author?: string } = { author: string; [k: string]: unknown }>(
  author: string,
  permlink: string,
): Promise<T | null> {
  try {
    const res = await HiveClient.database.call('get_content', [author, permlink]);
    return res?.author ? (res as T) : null;
  } catch (err) {
    if (isMissingPost(err)) return null;
    throw err;
  }
}
