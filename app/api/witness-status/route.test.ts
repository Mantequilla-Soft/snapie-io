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

describe('GET /api/witness-status', () => {
  it('cancels a non-OK node body and reads JSON from the next node', async () => {
    const failed = streamResponse(502, { error: 'down' });
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('api.hive.blog')) return failed.res;
      return new Response(
        JSON.stringify({ result: { last_confirmed_block_num: 42 } }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ lastBlock: 42 });
    await Promise.resolve();
    expect(failed.wasCancelled()).toBe(true);
  });
});
