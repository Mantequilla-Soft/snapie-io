import { useCallback, useEffect, useState } from 'react';

/** Wait before the one retry. A rate-limited or flaky first request has a moment to clear. */
export const IMAGE_RETRY_DELAY_MS = 1500;
/** Random extra wait so a screen of failed cards does not retry in the same instant. */
export const IMAGE_RETRY_JITTER_MS = 1000;

type RetryState = { attempt: number; status: 'loading' | 'waiting' | 'failed' };

/**
 * One retry for an image that failed to load. A 429 from `/img`, a dropped
 * connection, or a cold upstream is usually gone a moment later; showing the
 * fallback for good on the first error left feed cards blank until reload.
 *
 * `attempt` is for the `key` of the image element, so the retry is a fresh
 * request (the failed response was not cached). `waiting` means the first
 * try failed and the retry has not started; render the placeholder, not the
 * fallback. `failed` is the second error: show the fallback.
 */
export function useImageRetryOnce() {
  const [state, setState] = useState<RetryState>({ attempt: 0, status: 'loading' });

  useEffect(() => {
    if (state.status !== 'waiting') return undefined;
    const timer = setTimeout(
      () => setState((current) => ({ attempt: current.attempt + 1, status: 'loading' })),
      IMAGE_RETRY_DELAY_MS + Math.random() * IMAGE_RETRY_JITTER_MS,
    );
    return () => clearTimeout(timer);
  }, [state.status]);

  const onError = useCallback(() => {
    setState((current) => (current.attempt === 0 ? { ...current, status: 'waiting' } : { ...current, status: 'failed' }));
  }, []);

  return { attempt: state.attempt, waiting: state.status === 'waiting', failed: state.status === 'failed', onError };
}
