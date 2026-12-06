// Snapie Points gating.
//
// Two independent concerns, deliberately not conflated:
//   1. Rollout switch — POINTS_FEATURE_FLAG ships the whole feature dark until
//      flipped on (same ship-dark pattern as the discovery engine).
//   2. Eligibility — who actually earns. The model is a BLOCKLIST, not an
//      allowlist: everyone earns EXCEPT accounts muted in the Snapie community
//      (enforced server-side via mutedAccountsManager — see the award route).
//
// The allowlist below is only an OPTIONAL dogfood restriction: empty by default
// (= everyone eligible), set it to soft-launch earning to a few test accounts
// before opening it up. It is never the eligibility model on its own.

export const POINTS_FEATURE_FLAG = process.env.NEXT_PUBLIC_ENABLE_POINTS === 'true';

// Independent rollout switch for the Points Roulette mini-game — ship-dark
// like the base points feature, but toggled separately so roulette can go
// live (or dark again) without touching earning/purchasing. A route should
// still also require POINTS_FEATURE_FLAG-gated eligibility (roulette spends
// an existing points balance, so it's meaningless without points).
export const ROULETTE_FEATURE_FLAG = process.env.NEXT_PUBLIC_ENABLE_POINTS_ROULETTE === 'true';

// Same independent-rollout-switch shape as Roulette above — the item market
// (Phase 0: admin-seeded catalog, buy, throw, "The Pile") ships dark until
// flipped on, separately from base points earning/purchasing.
export const ITEM_MARKET_FEATURE_FLAG = process.env.NEXT_PUBLIC_ENABLE_POINTS_MARKET === 'true';

// Independent rollout switch for the Games section (score → Snapie Points
// conversion). Like Roulette/Market, ships dark and is toggled separately.
// A route should still also require POINTS_FEATURE_FLAG since games award
// the same points currency.
export const GAMES_FEATURE_FLAG = process.env.NEXT_PUBLIC_ENABLE_GAMES === 'true';

/** Rows painted on /leaderboard. Lives here so client components can read
 *  the cap without importing the server loader (that import pulls mongoose). */
export const LEADERBOARD_TOP_N = 100;

function parseList(raw: string | undefined): string[] {
  return (raw || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

const CLIENT_ALLOWLIST = parseList(process.env.NEXT_PUBLIC_POINTS_ALLOWLIST);

/** UI-side gate — decides whether points affordances render. Feature on + logged
 *  in, and (only if a dogfood allowlist is configured) membership in it. Does
 *  NOT check community mutes — that's server-authoritative, so a muted account
 *  might see the affordance but simply never earns. */
export function isPointsEnabledFor(username?: string | null): boolean {
  if (!POINTS_FEATURE_FLAG || !username) return false;
  if (CLIENT_ALLOWLIST.length > 0) return CLIENT_ALLOWLIST.includes(username.toLowerCase());
  return true;
}

// Server-only dogfood restriction (no NEXT_PUBLIC prefix). Empty = everyone
// passes this gate; the mute check in the award route is what actually excludes.
const SERVER_ALLOWLIST = parseList(process.env.POINTS_ALLOWLIST ?? process.env.NEXT_PUBLIC_POINTS_ALLOWLIST);

/** Optional dogfood allowlist gate, checked before the mute blocklist. Empty
 *  allowlist ⇒ everyone passes (production model). */
export function passesPointsAllowlist(username?: string | null): boolean {
  if (!username) return false;
  if (SERVER_ALLOWLIST.length === 0) return true;
  return SERVER_ALLOWLIST.includes(username.toLowerCase());
}
