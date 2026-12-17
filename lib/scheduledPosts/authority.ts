/**
 * Scheduled snaps and posts are published later by Snapie Auth with @snapie's
 * posting key, so the author must have granted that account posting authority
 * on-chain
 * (`posting.account_auths`). This module is pure (no server or browser
 * imports) so the composer and the publisher agree on what "granted" means.
 */

/** Account whose posting authority publishes scheduled content: Snapie
 *  Auth's service account (its SNAPIE_ACCOUNT), the same one Snapie's join
 *  flow already grants, so those users can schedule without an extra step.
 *  It must match the account Snapie Auth signs as. */
export function getSchedulerAccount(env: Record<string, string | undefined> = process.env): string {
  return (env.NEXT_PUBLIC_POSTING_AUTHORITY_ACCOUNT?.trim() || 'snapie').toLowerCase();
}

export interface PostingAuthority {
  weight_threshold: number;
  account_auths: ReadonlyArray<readonly [string, number] | [string, number]>;
}

/** True when `scheduler` alone can sign posting ops for this account: it is
 *  listed in `account_auths` with a weight that clears the threshold. */
export function hasGrantedScheduler(
  posting: PostingAuthority | null | undefined,
  scheduler: string,
): boolean {
  if (!posting) return false;
  const threshold = posting.weight_threshold ?? 1;
  return posting.account_auths.some(
    ([name, weight]) => String(name).toLowerCase() === scheduler && weight >= threshold,
  );
}
