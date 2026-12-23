import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./lib/scheduledPosts/worker', () => ({
  startScheduledPostsWorker: vi.fn(),
}));
vi.mock('./lib/discovery/warmup', () => ({
  warmDiscoveryPools: vi.fn(() => Promise.resolve()),
}));

const FLAG = Symbol.for('snapie.abortStackMaterialized');
const originalAbort = AbortController.prototype.abort;
const originalRuntime = process.env.NEXT_RUNTIME;

function restoreAbort() {
  AbortController.prototype.abort = originalAbort;
  delete (AbortController.prototype as unknown as Record<symbol, unknown>)[FLAG];
}

beforeEach(() => {
  restoreAbort();
  vi.resetModules();
});

afterEach(() => {
  restoreAbort();
  if (originalRuntime === undefined) delete process.env.NEXT_RUNTIME;
  else process.env.NEXT_RUNTIME = originalRuntime;
});

describe('instrumentation register abort stack materialization', () => {
  it('wraps AbortController.prototype.abort once on the Node runtime', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    const { register } = await import('./instrumentation');
    await register();
    const wrapped = AbortController.prototype.abort;
    expect(wrapped).not.toBe(originalAbort);

    await register();
    expect(AbortController.prototype.abort).toBe(wrapped);

    let reads = 0;
    const reason = new Error('This render completed successfully. Aborting to save work.');
    Object.defineProperty(reason, 'stack', {
      configurable: true,
      get() {
        reads += 1;
        return 'stack';
      },
    });
    const controller = new AbortController();
    controller.abort(reason);
    expect(controller.signal.aborted).toBe(true);
    expect(controller.signal.reason).toBe(reason);
    expect(reads).toBe(1);
  });

  it('does not wrap abort when NEXT_RUNTIME is not nodejs', async () => {
    process.env.NEXT_RUNTIME = 'edge';
    const { register } = await import('./instrumentation');
    await register();
    expect(AbortController.prototype.abort).toBe(originalAbort);
    expect((AbortController.prototype as unknown as Record<symbol, unknown>)[FLAG]).toBeUndefined();
  });

  it('materializes stack on object abort reasons and keeps signal.reason', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    const { register } = await import('./instrumentation');
    await register();

    let reads = 0;
    const reason = new Error('This render completed successfully. Aborting to save work.');
    Object.defineProperty(reason, 'stack', {
      configurable: true,
      get() {
        reads += 1;
        return 'captured';
      },
    });

    const controller = new AbortController();
    let eventReason: unknown;
    controller.signal.addEventListener('abort', () => {
      eventReason = controller.signal.reason;
    });
    controller.abort(reason);

    expect(reads).toBe(1);
    expect(controller.signal.reason).toBe(reason);
    expect(eventReason).toBe(reason);
  });

  it('passes through non-object abort reasons and still fires abort', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    const { register } = await import('./instrumentation');
    await register();

    const cases: unknown[] = ['stopped', 7, null];
    for (const reason of cases) {
      const controller = new AbortController();
      let eventReason: unknown = Symbol('unset');
      controller.signal.addEventListener('abort', () => {
        eventReason = controller.signal.reason;
      });
      controller.abort(reason as never);
      expect(controller.signal.reason).toBe(reason);
      expect(eventReason).toBe(reason);
    }

    const omitted = new AbortController();
    let omittedEvent = false;
    omitted.signal.addEventListener('abort', () => {
      omittedEvent = true;
    });
    omitted.abort();
    expect(omitted.signal.aborted).toBe(true);
    expect(omittedEvent).toBe(true);
    expect(omitted.signal.reason).toBeInstanceOf(DOMException);

    const explicitUndefined = new AbortController();
    explicitUndefined.abort(undefined);
    expect(explicitUndefined.signal.aborted).toBe(true);
    expect(explicitUndefined.signal.reason).toBeInstanceOf(DOMException);
  });
});
