import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSidecarFeed } from './sidecarClient';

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

describe('fetchSidecarFeed', () => {
  it('cancels a non-OK sidecar body', async () => {
    const failed = streamResponse(500, { error: 'down' });
    vi.stubGlobal('fetch', vi.fn(async () => failed.res));
    await expect(fetchSidecarFeed({ limit: 10 })).resolves.toEqual({
      items: [],
      hasMore: false,
      failed: true,
    });
    await Promise.resolve();
    expect(failed.wasCancelled()).toBe(true);
  });

  it('parses JSON on an OK sidecar response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [], hasMore: false }), { status: 200 }),
      ),
    );
    await expect(fetchSidecarFeed({ limit: 10 })).resolves.toEqual({ items: [], hasMore: false });
  });
});
