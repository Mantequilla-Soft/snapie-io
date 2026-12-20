const ABORT_STACK_MATERIALIZED = Symbol.for('snapie.abortStackMaterialized');

type AbortControllerPrototype = {
  abort: (this: AbortController, reason?: unknown) => void;
  [ABORT_STACK_MATERIALIZED]?: boolean;
};

/**
 * facebook/react#37288 / vercel/next.js#84648: React Flight aborts its cache
 * controller with an Error whose lazily captured V8 stack keeps the finished
 * render alive. Reading `reason.stack` formats the stack into a string and
 * drops the CallSiteInfo array. This workaround can be removed once React's
 * upstream fix lands in Next.js.
 */
export function installAbortStackMaterialize() {
  const proto = AbortController.prototype as unknown as AbortControllerPrototype;
  if (proto[ABORT_STACK_MATERIALIZED]) return;
  proto[ABORT_STACK_MATERIALIZED] = true;

  const originalAbort = proto.abort;
  proto.abort = function abort(this: AbortController, reason?: unknown) {
    if (reason !== null && typeof reason === 'object') {
      try {
        void (reason as { stack?: unknown }).stack;
      } catch {
        // A throwing stack getter must not block abort.
      }
    }
    if (arguments.length === 0) return originalAbort.call(this);
    return originalAbort.call(this, reason);
  };
}

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  installAbortStackMaterialize();
  // Loaded from disk so the edge instrumentation bundle never parses Node
  // builtins. process.cwd() is the app root under `next start`.
  // Home HTML holds framework scripts unless SNAPIE_DEFER_FRAMEWORK_SCRIPTS=0.
  const load = eval('require') as NodeRequire;
  const { installDeferredScriptResponse } = load(
    process.cwd() + '/lib/perf/installDeferredScriptResponse.js',
  );
  installDeferredScriptResponse();

  await startNodeOnlyServices();
}

/** Publishes scheduled posts once a minute (no OS cron). The import must sit
 *  inside this positive NEXT_RUNTIME check: Next compiles it out of the edge
 *  bundle only in this form, not after the early return above. */
async function startNodeOnlyServices() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startScheduledPostsWorker } = await import('./lib/scheduledPosts/worker');
    startScheduledPostsWorker();
    // Fill the discovery pools now so the first visitor after a deploy
    // doesn't wait on a ~12 s Hive walk. Not awaited: boot doesn't wait.
    const { warmDiscoveryPools } = await import('./lib/discovery/warmup');
    void warmDiscoveryPools();
  }
}
