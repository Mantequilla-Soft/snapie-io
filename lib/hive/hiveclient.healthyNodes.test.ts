import { afterEach, describe, expect, it, vi } from 'vitest';

// No `window` is defined here, so hiveclient.tsx takes the server branch and
// kicks off fetchHealthyNodes() at module load. Stub fetch before the import
// so that startup call never reaches the network.
const fetchMock = vi.hoisted(() => {
  const mock = vi.fn(async () => new Response('[]', { status: 200 }));
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
});

vi.mock('@hiveio/dhive', () => ({
  Client: vi.fn().mockImplementation(function MockClient() {}),
}));

import { fetchHealthyNodes } from './hiveclient';

const FALLBACK_NODES = [
  'https://api.hive.blog',
  'https://api.openhive.network',
  'https://techcoderx.com',
  'https://rpc.mahdiyari.info',
  'https://api.c0ff33a.uk',
];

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

describe('fetchHealthyNodes', () => {
  it('cancels a non-OK beacon body and returns the fallback nodes', async () => {
    expect(typeof window).toBe('undefined');
    expect(fetchMock).toHaveBeenCalledWith('https://beacon.peakd.com/api/nodes');
    const failed = streamResponse(503, { error: 'down' });
    vi.stubGlobal('fetch', vi.fn(async () => failed.res));
    await expect(fetchHealthyNodes()).resolves.toEqual(FALLBACK_NODES);
    await Promise.resolve();
    expect(failed.wasCancelled()).toBe(true);
  });

  it('returns healthy beacon nodes on an OK response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify([
            { endpoint: 'https://a.example', score: 90 },
            { endpoint: 'https://b.example', score: 95 },
            { endpoint: 'https://c.example', score: 10 },
          ]),
          { status: 200 },
        ),
      ),
    );
    await expect(fetchHealthyNodes()).resolves.toEqual(['https://b.example', 'https://a.example']);
  });
});
