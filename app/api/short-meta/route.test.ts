import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';
import {
  SHORT_META_TTL_MS,
  resetShortMetaCacheForTests,
} from '@/lib/shorts/shortMetaCache';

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

function hivePost() {
  return {
    result: {
      author: 'alice',
      title: 'Hello short',
      body: 'Hello short',
      json_metadata: '{}',
      active_votes: [],
      children: 0,
      pending_payout_value: '0.000 HBD',
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetShortMetaCacheForTests();
});

describe('GET /api/short-meta', () => {
  it('serves a cached hit and refetches after the TTL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000);
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('play.3speak.tv')) {
        return new Response(JSON.stringify({ success: true, thumbnail: 'thumb', title: 'Watch' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify(hivePost()), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const req = () =>
      GET(new NextRequest('http://127.0.0.1:3310/api/short-meta?v=alice/hello'));

    const first = await req();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ author: 'alice', title: 'Hello short' });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const hit = await req();
    expect(hit.status).toBe(200);
    expect(await hit.json()).toMatchObject({ author: 'alice', title: 'Hello short' });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.setSystemTime(1_000 + SHORT_META_TTL_MS);
    const again = await req();
    expect(again.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('cancels a non-OK Hive body and a non-OK watch body', async () => {
    const hiveFail = streamResponse(503, { error: 'down' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => hiveFail.res),
    );
    const failed = await GET(new NextRequest('http://127.0.0.1:3310/api/short-meta?v=alice/miss'));
    expect(failed.status).toBe(502);
    await Promise.resolve();
    expect(hiveFail.wasCancelled()).toBe(true);

    resetShortMetaCacheForTests();
    const watchFail = streamResponse(404, { error: 'missing' });
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('play.3speak.tv')) return watchFail.res;
      return new Response(JSON.stringify(hivePost()), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const ok = await GET(new NextRequest('http://127.0.0.1:3310/api/short-meta?v=alice/watch-miss'));
    expect(ok.status).toBe(200);
    const data = await ok.json();
    expect(data.title).toBe('Hello short');
    await Promise.resolve();
    expect(watchFail.wasCancelled()).toBe(true);
  });
});
