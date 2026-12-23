import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { cachedDisplayImagePath, FEED_DISPLAY_WIDTH } from '@/lib/images/feedImageSrc';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(),
}));

vi.mock('node:http', () => {
  class Agent {
    destroy() {}
  }
  const request = vi.fn();
  return { default: { request, Agent }, request, Agent };
});

vi.mock('node:https', () => {
  class Agent {
    destroy() {}
  }
  const request = vi.fn();
  return { default: { request, Agent }, request, Agent };
});

import { GET } from './route';

beforeEach(() => {
  vi.mocked(lookup).mockReset();
  vi.mocked(http.request).mockReset();
  vi.mocked(https.request).mockReset();
  vi.mocked(lookup).mockResolvedValue([{ address: '1.1.1.1', family: 4 }] as never);
});

describe('GET /img/[width]/[file] retention', () => {
  it('does not keep the upstream image reachable from a request or socket that outlives the response', async () => {
    // Same leak as fetchProxiedImage: a finished socket can stay reachable
    // after the handler returns. The /img route must not pin the body.
    // A WeakRef of the mock's emitted Buffer would still collect if the
    // proxy leaked the concatenated copy, so this captures that copy.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    // JPEG decoders ignore trailing bytes. Pad past the 4 MB proxy cache
    // limit so the shared cache does not keep the body.
    const jpeg = await sharp({
      create: { width: 32, height: 16, channels: 3, background: '#00a8ff' },
    }).jpeg().toBuffer();
    let body: Buffer | undefined = Buffer.concat([jpeg, Buffer.alloc(5 * 1024 * 1024)]);
    const lingering: { lookup?: unknown; req?: EventEmitter; res?: EventEmitter } = {};

    vi.mocked(http.request).mockImplementation(((
      _target: URL,
      options: { lookup?: unknown },
      cb: (res: EventEmitter) => void,
    ) => {
      const req = new EventEmitter() as EventEmitter & {
        end: () => void;
        destroy: (err?: Error) => void;
        setTimeout: (ms: number, fn: () => void) => void;
      };
      req.setTimeout = (_ms, fn) => {
        req.once('timeout', fn);
      };
      req.destroy = (err?: Error) => {
        if (err) req.emit('error', err);
      };
      req.once('response', cb);
      req.end = () => {
        const payload = body!;
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          destroy: () => void;
          resume: () => void;
        };
        res.statusCode = 200;
        res.headers = { 'content-type': 'image/jpeg', 'content-length': String(payload.length) };
        res.destroy = () => undefined;
        res.resume = () => undefined;
        lingering.req = req;
        lingering.res = res;
        queueMicrotask(() => {
          req.emit('response', res);
          res.emit('data', payload.subarray(0, 1024 * 1024));
          res.emit('data', payload.subarray(1024 * 1024));
          res.emit('end');
        });
      };
      lingering.lookup = options.lookup;
      return req;
    }) as never);

    const realConcat = Buffer.concat.bind(Buffer);
    let upstream: Buffer | undefined;
    Buffer.concat = ((list: Uint8Array[], totalLength?: number) => {
      const out = realConcat(list, totalLength);
      if (out.length > 4 * 1024 * 1024) upstream = out;
      return out;
    }) as typeof Buffer.concat;

    const original = 'http://cdn.example/gc-img-route.jpg';
    const path = cachedDisplayImagePath(original, FEED_DISPLAY_WIDTH);
    const parts = path.split('/');
    let response: Response | undefined;
    let bytes: Buffer | undefined;
    try {
      response = await GET(
        new NextRequest(new URL(path, 'http://127.0.0.1:3310'), {
          headers: { 'cf-connecting-ip': '203.0.113.240' },
        }),
        { params: Promise.resolve({ width: parts[2], file: parts[3] }) },
      );
      expect(response.status).toBe(200);
      bytes = Buffer.from(await response.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(0);
    } finally {
      Buffer.concat = realConcat;
    }

    expect(upstream?.length).toBe(body!.length);
    const collected = new WeakRef(upstream!);
    upstream = undefined;
    body = undefined;
    bytes = undefined;
    response = undefined;
    // Drop the mock implementation so it cannot keep the emitted payload,
    // and drop the call log. Only the lingering request objects stay.
    vi.mocked(http.request).mockReset();

    await new Promise((done) => setImmediate(done));
    gc();
    await new Promise((done) => setImmediate(done));
    gc();
    await new Promise((done) => setImmediate(done));

    expect(collected.deref()).toBeUndefined();
    expect(lingering.req?.listenerCount('error')).toBe(1);
    expect(lingering.req?.listenerCount('timeout')).toBe(0);
    expect(lingering.res?.listenerCount('data')).toBe(0);
    expect(lingering.res?.listenerCount('end')).toBe(0);
    expect(lingering.lookup).toBeTypeOf('function');
  });
});
