/**
 * A tab opened before a deploy keeps running the old build's JavaScript. When
 * it later pulls in a file from the new build, the two disagree: a chunk the
 * old code asks for is gone (ChunkLoadError), or a module it imports exports
 * different names, so a call fails with "(0 , a.A) is not a function". A
 * reload loads one consistent build and the page works.
 *
 * A real bug throws the same TypeError, so the reload happens at most once a
 * minute per tab: a page that still fails right after it shows the error.
 */

const RELOADED_AT_KEY = 'snapie:stale-deploy-reload-at';
export const STALE_RELOAD_COOLDOWN_MS = 60_000;

export function isStaleDeployError(error: { name?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.name === 'ChunkLoadError') return true;
  const message = error.message ?? '';
  return /Loading (CSS )?chunk [\w-]+ failed/i.test(message)
    || /Failed to fetch dynamically imported module/i.test(message)
    || /is not a (function|constructor)/.test(message);
}

/** True if this tab has not just reloaded for the same reason; records the reload. */
export function claimStaleDeployReload(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(RELOADED_AT_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < STALE_RELOAD_COOLDOWN_MS) return false;
    storage.setItem(RELOADED_AT_KEY, String(now));
    return true;
  } catch {
    // Storage blocked: without a guard a reload could loop, so don't reload.
    return false;
  }
}
