/**
 * Publishes due scheduled posts from inside the running app: once a minute,
 * started at server boot by instrumentation.ts. No OS cron job or endpoint.
 *
 * Safe with more than one app process on the same database: each due row is
 * claimed atomically (see publisher.ts), so two processes never publish the
 * same post. Within a process, a run that is still going skips the next tick.
 */

export const TICK_MS = 60_000;

declare global {
  // eslint-disable-next-line no-var
  var _scheduledPostsWorker: ReturnType<typeof setInterval> | undefined;
}

/** Runs only where it can publish: Mongo plus Snapie Auth's internal API.
 *  SCHEDULED_POSTS_WORKER=off turns it off explicitly. */
export function workerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.SCHEDULED_POSTS_WORKER === 'off') return false;
  return Boolean(env.MONGODB_URI && env.SNAPIE_AUTH_URL?.trim() && env.SNAPIE_AUTH_INTERNAL_KEY?.trim());
}

/** One tick, never overlapping a run still in progress. Exported for tests. */
export function makeTick(run: () => Promise<{ published: number; retried: number; failed: number }>) {
  let running = false;
  return async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      const s = await run();
      if (s.published || s.retried || s.failed) {
        console.log(`[scheduled-posts] published ${s.published}, retrying ${s.retried}, failed ${s.failed}`);
      }
    } catch (err) {
      console.error('[scheduled-posts] run failed:', err);
    } finally {
      running = false;
    }
  };
}

export function startScheduledPostsWorker(): void {
  if (global._scheduledPostsWorker || !workerEnabled()) return;
  const tick = makeTick(async () => {
    const { publishDueScheduledPosts } = await import('./service');
    return publishDueScheduledPosts();
  });
  const timer = setInterval(() => { void tick(); }, TICK_MS);
  // Never keep the process alive just for this.
  timer.unref?.();
  global._scheduledPostsWorker = timer;
  console.log('[scheduled-posts] worker started');
}
