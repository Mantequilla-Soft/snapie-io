export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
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
