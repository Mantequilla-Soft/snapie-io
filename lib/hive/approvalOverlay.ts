// The transaction-approval overlay is not reference-counted by itself.
// Two overlapping wallet requests used to call show/hide independently, so
// a queued request could put the overlay back up after the user dismissed
// the first one. Depth plus a suppress flag keeps a dismiss stuck until
// every in-flight request has finished.

type OverlayState = {
  depth: number;
  suppressed: boolean;
  tail: Promise<void>;
  releaseActive: (() => void) | null;
};

/** How long a dismissed request keeps its turn if the wallet never answers.
 *  Matches HiveAuth's own request timeout. */
export const DISMISSED_TURN_MS = 60_000;

const KEY = '__snapieApprovalOverlay';

function state(): OverlayState {
  const g = globalThis as typeof globalThis & { [KEY]?: OverlayState };
  if (!g[KEY]) g[KEY] = { depth: 0, suppressed: false, tail: Promise.resolve(), releaseActive: null };
  return g[KEY];
}

/**
 * Wait until no other wallet request is open. The page stays usable while a
 * vote is pending, so a second action can start before the first is approved;
 * sending both to the wallet at once could lose one. Resolves to a release
 * function. Dismissing the card does not cancel the wallet's request, so the
 * turn is kept until the wallet answers, or DISMISSED_TURN_MS at most.
 */
export async function takeApprovalTurn(): Promise<() => void> {
  const overlay = state();
  const previous = overlay.tail;
  let finish: () => void = () => {};
  const held = new Promise<void>((resolve) => { finish = resolve; });
  overlay.tail = previous.then(() => held);
  await previous;
  const release = () => {
    if (overlay.releaseActive === release) overlay.releaseActive = null;
    finish();
  };
  overlay.releaseActive = release;
  return release;
}

/** Returns whether this request should show the overlay. */
export function beginApproval(): boolean {
  const overlay = state();
  overlay.depth += 1;
  return !overlay.suppressed;
}

/** Returns whether the overlay should hide (no requests left). */
export function endApproval(): boolean {
  const overlay = state();
  overlay.depth = Math.max(0, overlay.depth - 1);
  if (overlay.depth === 0) {
    overlay.suppressed = false;
    return true;
  }
  return false;
}

/** Hide the overlay and ignore show requests until the current ones finish. */
export function suppressApproval(): void {
  const overlay = state();
  overlay.suppressed = true;
  const release = overlay.releaseActive;
  if (!release) return;
  setTimeout(() => {
    if (overlay.releaseActive !== release) return;
    // Given up on: let the next request show its own card.
    overlay.suppressed = false;
    release();
  }, DISMISSED_TURN_MS);
}

export function resetApprovalOverlayForTests(): void {
  delete (globalThis as typeof globalThis & { [KEY]?: OverlayState })[KEY];
}
