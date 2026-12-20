import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import { resetImageDimensionCacheForTests, resolveImageDimensions } from './imageDimensions';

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

beforeEach(() => {
  resetImageDimensionCacheForTests();
  vi.mocked(lookup).mockReset();
  vi.mocked(http.request).mockReset();
  vi.mocked(https.request).mockReset();
  vi.mocked(lookup).mockResolvedValue([{ address: '1.1.1.1', family: 4 }] as never);
});

afterEach(() => {
  resetImageDimensionCacheForTests();
});

describe('resolveImageDimensions retention', () => {
  it('does not keep the downloaded body reachable after dimensions are measured', async () => {
    // Dimensions are a few bytes and are cached. The downloaded image must
    // still be collectable. The proxy concatenates mock chunks into a new
    // Buffer, so a WeakRef of those chunks can collect even if that copy
    // leaked. Capture the concatenated body instead: that is what a retained
    // proxy scope would keep alive.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    const jpeg = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#112233' },
    }).jpeg().toBuffer();
    // Over the 4 MB proxy cache limit so the shared cache does not keep it.
    let chunkA: Buffer | undefined = Buffer.concat([jpeg, Buffer.alloc(3 * 1024 * 1024)]);
    let chunkB: Buffer | undefined = Buffer.alloc(2 * 1024 * 1024);
    const payloadLength = chunkA.length + chunkB.length;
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
        // Read chunks from the outer lets at emit time so the lingering
        // request does not keep those Buffers after the test drops them.
        const first = chunkA!;
        const second = chunkB!;
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          destroy: () => void;
          resume: () => void;
        };
        res.statusCode = 200;
        res.headers = {
          'content-type': 'image/jpeg',
          'content-length': String(first.length + second.length),
        };
        res.destroy = () => undefined;
        res.resume = () => undefined;
        lingering.req = req;
        lingering.res = res;
        queueMicrotask(() => {
          req.emit('response', res);
          res.emit('data', first);
          res.emit('data', second);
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

    let size: { width: number; height: number } | null = null;
    try {
      size = await resolveImageDimensions('http://cdn.example/gc-dims.jpg');
    } finally {
      Buffer.concat = realConcat;
    }
    expect(size).toEqual({ width: 40, height: 20 });
    expect(upstream?.length).toBe(payloadLength);

    const collected = new WeakRef(upstream!);
    upstream = undefined;
    chunkA = undefined;
    chunkB = undefined;
    size = null;
    vi.mocked(http.request).mockReset();

    await new Promise((done) => setImmediate(done));
    gc();
    await new Promise((done) => setImmediate(done));
    gc();
    await new Promise((done) => setImmediate(done));

    expect(collected.deref()).toBeUndefined();
    expect(lingering.req?.listenerCount('error')).toBe(1);
    expect(lingering.lookup).toBeTypeOf('function');
  });
});
