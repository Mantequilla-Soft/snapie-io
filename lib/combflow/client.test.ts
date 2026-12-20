import { afterEach, describe, expect, it, vi } from 'vitest';
import { CombflowHttpError, fetchCombflowPost } from './client';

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

describe('fetchCombflowPost', () => {
  it('cancels a non-OK body before throwing', async () => {
    const failed = streamResponse(404, { error: 'missing' });
    vi.stubGlobal('fetch', vi.fn(async () => failed.res));
    await expect(fetchCombflowPost('alice', 'post')).rejects.toBeInstanceOf(CombflowHttpError);
    await Promise.resolve();
    expect(failed.wasCancelled()).toBe(true);
  });

  it('parses JSON on an OK response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ categories: ['art'] }), { status: 200 })),
    );
    await expect(fetchCombflowPost('alice', 'post')).resolves.toEqual({ categories: ['art'] });
  });
});
