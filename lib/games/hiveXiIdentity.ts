import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

/**
 * Signs the short-lived ticket that tells Hive XI which Hive account is using
 * the page. Hive XI's backend verifies it with the same secret, then checks
 * iss, aud, exp, its own nonce, and that the jti was not used before.
 *
 * HIVE_XI_IDENTITY_SECRET is shared with that team, so it must never be the
 * chat or game-ticket secret. There is no development fallback: a ticket
 * signed with a key Hive XI doesn't have is useless.
 */
export const HIVE_XI_SECRET_ENV = 'HIVE_XI_IDENTITY_SECRET';
export const HIVE_XI_TICKET_SECONDS = 60;
const MIN_SECRET_LENGTH = 32;
const HIVE_NAME = /^[a-z0-9.-]{3,16}$/;

/** The signing key, or null when it is unset or too short. */
export function hiveXiSecret(): string | null {
  const secret = process.env[HIVE_XI_SECRET_ENV];
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

/**
 * True for a real Hive account name. Snapie Blocks guest tokens are signed
 * with the chat secret and pass withChatAuth as `guest_<uuid>`; they must not
 * be vouched for as Hive accounts.
 */
export function isHiveAccountName(username: string): boolean {
  return HIVE_NAME.test(username);
}

export function issueHiveXiTicket(username: string, nonce: string, secret: string): string {
  return jwt.sign({ nonce }, secret, {
    algorithm: 'HS256',
    issuer: 'https://snapie.io',
    audience: 'hive-xi',
    subject: username,
    jwtid: randomUUID(),
    expiresIn: HIVE_XI_TICKET_SECONDS,
  });
}
