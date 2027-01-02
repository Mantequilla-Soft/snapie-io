/**
 * Hive XI: a game hosted by its own team and shown in an iframe at
 * /games/hive-xi. It is not a GameId: it has no score, session ticket or
 * points. Shared by the client and the server; the signing key lives in
 * lib/games/hiveXiIdentity.ts.
 */

/** Ship-dark switch, separate from GAMES_FEATURE_FLAG so Hive XI can be turned off alone. */
export const HIVE_XI_FEATURE_FLAG = process.env.NEXT_PUBLIC_ENABLE_HIVE_XI === 'true';

/** Exact origin of the game. Every postMessage is checked against it and sent only to it. */
export const HIVE_XI_ORIGIN = new URL(process.env.NEXT_PUBLIC_HIVE_XI_ORIGIN || 'https://hivexi.hivecuba.org').origin;

export const HIVE_XI_IDENTITY_PATH = '/api/games/hive-xi/identity';

const NONCE_RE = /^[A-Za-z0-9._~+/=-]{16,256}$/;

/** The nonce Hive XI's backend issued for one handshake. */
export function isValidHiveXiNonce(nonce: unknown): nonce is string {
  return typeof nonce === 'string' && NONCE_RE.test(nonce);
}

/**
 * The embed URL. `host` names which Snapie site is framing the game; Hive XI
 * maps each name to one fixed parent origin, so no URL is passed through.
 */
export function hiveXiEmbedUrl(snapieHostname: string): string {
  const host = snapieHostname === 'staging.snapie.io' ? 'snapie-staging' : 'snapie';
  return `${HIVE_XI_ORIGIN}/embed?host=${host}`;
}
