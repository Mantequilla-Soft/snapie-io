import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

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

describe('GET /api/active-users', () => {
  it('cancels a non-OK sidecar body and still returns the empty count', async () => {
    const failed = streamResponse(503, { error: 'down' });
    vi.stubGlobal('fetch', vi.fn(async () => failed.res));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: null, warming: false });
    await Promise.resolve();
    expect(failed.wasCancelled()).toBe(true);
  });

  it('parses JSON on an OK sidecar response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ count: 12, warming: false }), { status: 200 })),
    );
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 12, warming: false });
  });
});
