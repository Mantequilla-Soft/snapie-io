/**
 * Chat/session login challenges name the account they are for:
 * "snapie-chat:<username>:<uuid>".
 *
 * A delegated signer (an account the user granted posting authority, e.g.
 * @snapie via Snapie Auth) signs for many users with one key, and
 * verifyHiveSignature accepts such signatures. A bare nonce signed for one
 * user would therefore also verify as any other user who granted the same
 * signer. Snapie Auth only signs "<context>:<username>:…" messages for the
 * logged-in user, so binding the name into the challenge keeps every
 * signature to one account.
 */
const PREFIX = 'snapie-chat';

export function challengeFor(username: string, id: string): string {
  return `${PREFIX}:${username}:${id}`;
}

/** True when `challenge` was issued for `username` (in the format above). */
export function isChallengeFor(challenge: string, username: string): boolean {
  return challenge.startsWith(`${PREFIX}:${username}:`) && challenge.length > PREFIX.length + username.length + 2;
}
