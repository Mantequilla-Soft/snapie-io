import { useCallback, useEffect, useState } from 'react';

/** Wait before the one retry. A rate-limited or flaky first request has a moment to clear. */
export const IMAGE_RETRY_DELAY_MS = 1500;
/** Random extra wait so a screen of failed cards does not retry in the same instant. */
export const IMAGE_RETRY_JITTER_MS = 1000;

type RetryState = { src: string | null; attempt: number; status: 'loading' | 'waiting' | 'failed' };

/**
 * One retry for an image that failed to load. A 429 from `/img`, a dropped
 * connection, or a cold upstream is usually gone a moment later; showing the
 * fallback for good on the first error left feed cards blank until reload.
 *
 * `src` is the URL the component is showing. Each new `src` gets its own
 * retry: a component that swaps images without remounting (an equipped mood
 * badge changing, say) would otherwise give the new image no retry at all.
 *
 * `attempt` is for the `key` of the image element, so the retry is a fresh
 * request (the failed response was not cached). `waiting` means the first
 * try failed and the retry has not started; render the placeholder, not the
 * fallback. `failed` is the second error: show the fallback.
 */
export function useImageRetryOnce(src: string | null | undefined) {
  const key = src ?? null;
  const [stored, setState] = useState<RetryState>({ src: key, attempt: 0, status: 'loading' });
  // A different src starts over. Reset during render (React's pattern for
  // state derived from a prop), so the new image never renders with the old
  // image's spent retry.
  const state: RetryState = stored.src === key ? stored : { src: key, attempt: 0, status: 'loading' };
  if (state !== stored) setState(state);

  useEffect(() => {
    if (state.status !== 'waiting') return undefined;
    const timer = setTimeout(
      () => setState((current) =>
        current.src === key ? { ...current, attempt: current.attempt + 1, status: 'loading' } : current),
      IMAGE_RETRY_DELAY_MS + Math.random() * IMAGE_RETRY_JITTER_MS,
    );
    // Cleared when src changes too, so an old image's retry never fires for the new one.
    return () => clearTimeout(timer);
  }, [state.status, key]);

  const onError = useCallback(() => {
    setState((current) => {
      if (current.src !== key) return { src: key, attempt: 0, status: 'waiting' };
      return current.attempt === 0 ? { ...current, status: 'waiting' } : { ...current, status: 'failed' };
    });
  }, [key]);

  return { attempt: state.attempt, waiting: state.status === 'waiting', failed: state.status === 'failed', onError };
}
