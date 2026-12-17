import { describe, it, expect, vi } from 'vitest';
import { makeTick, workerEnabled } from './worker';

describe('workerEnabled', () => {
  const ready = { MONGODB_URI: 'mongodb://x', SNAPIE_AUTH_URL: 'http://auth', SNAPIE_AUTH_INTERNAL_KEY: 'k' };

  it('runs only when it can reach Mongo and Snapie Auth', () => {
    expect(workerEnabled(ready)).toBe(true);
    expect(workerEnabled({ ...ready, SNAPIE_AUTH_INTERNAL_KEY: ' ' })).toBe(false);
    expect(workerEnabled({ ...ready, MONGODB_URI: undefined })).toBe(false);
  });

  it('can be turned off', () => {
    expect(workerEnabled({ ...ready, SCHEDULED_POSTS_WORKER: 'off' })).toBe(false);
  });
});

describe('makeTick', () => {
  it('skips a tick while the previous run is still going', async () => {
    const idle = { published: 0, retried: 0, failed: 0 };
    let finish!: () => void;
    const run = vi.fn()
      .mockImplementationOnce(() => new Promise<typeof idle>(resolve => { finish = () => resolve(idle); }))
      .mockResolvedValue(idle);
    const tick = makeTick(run);
    const first = tick();
    await tick();
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    await first;
    await tick();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps ticking after a run throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const run = vi.fn().mockRejectedValueOnce(new Error('mongo down')).mockResolvedValue({ published: 0, retried: 0, failed: 0 });
    const tick = makeTick(run);
    await tick();
    await tick();
    expect(run).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});
