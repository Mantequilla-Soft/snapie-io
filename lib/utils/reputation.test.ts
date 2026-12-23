import { afterEach, describe, expect, it, vi } from 'vitest';

// Keep the Hive client (and its server-side beacon fetch) out of this test.
vi.mock('@/lib/hive/muted-accounts', () => ({
  mutedAccountsManager: { getMutedList: vi.fn(async () => new Set<string>()) },
}));

import { getUserReputation } from './reputation';

function streamResponse(status: number, payload: unknown) {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(payload)));
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    res: new Response(stream, { status, headers: { 'content-type': 'application/json' } }),
    wasCancelled: () => cancelled,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getUserReputation', () => {
  it('cancels a non-OK reputation body and returns the neutral default', async () => {
    const failed = streamResponse(500, { error: 'down' });
    vi.stubGlobal('fetch', vi.fn(async () => failed.res));
    await expect(getUserReputation('non-ok-user')).resolves.toBe(25);
    await Promise.resolve();
    expect(failed.wasCancelled()).toBe(true);
  });

  it('returns the parsed reputation on an OK response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(42), { status: 200 })),
    );
    await expect(getUserReputation('ok-user')).resolves.toBe(42);
  });
});
