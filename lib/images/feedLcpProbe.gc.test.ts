import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { probeFeedImageHead } from './feedLcpProbe';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(),
}));

vi.mock('node:http', () => ({
  default: { request: vi.fn() },
  request: vi.fn(),
}));

vi.mock('node:https', () => ({
  default: { request: vi.fn() },
  request: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(lookup).mockReset();
  vi.mocked(http.request).mockReset();
  vi.mocked(https.request).mockReset();
  vi.mocked(lookup).mockResolvedValue([{ address: '1.1.1.1', family: 4 }] as never);
});

describe('feed LCP HEAD probe retention', () => {
  it('does not keep headPinned reachable from a request or socket that outlives the probe', async () => {
    // In production a finished request's socket can stay reachable for a
    // while (from timers, and from the stack of an error React keeps per
    // render). Keep the same objects alive here: the request, the response,
    // the request options, and the socket's pinned lookup.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    const lingering: {
      lookup?: unknown;
      options?: unknown;
      req?: EventEmitter;
      res?: EventEmitter;
    } = {};
    let errorListener: unknown;

    vi.mocked(http.request).mockImplementation(((
      _target: URL,
      options: { lookup?: unknown; signal?: AbortSignal },
      cb: (res: EventEmitter) => void,
    ) => {
      // Like node:http: the response callback is a listener, and the
      // request keeps the options (including the pinned lookup and abort
      // signal) for the life of the socket.
      const req = new EventEmitter() as EventEmitter & {
        end: () => void;
        destroy: (err?: Error) => void;
      };
      req.destroy = (err?: Error) => {
        if (err) req.emit('error', err);
      };
      req.once('response', cb);
      queueMicrotask(() => { errorListener = req.listeners('error')[0]; });
      req.end = () => {
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          resume: () => void;
        };
        res.statusCode = 200;
        res.headers = { 'content-type': 'image/jpeg', 'content-length': '1200' };
        res.resume = () => undefined;
        lingering.req = req;
        lingering.res = res;
        queueMicrotask(() => {
          req.emit('response', res);
        });
      };
      lingering.lookup = options.lookup;
      lingering.options = options;
      return req;
    }) as never);

    const probe = await probeFeedImageHead('http://cdn.example/gc-head.jpg');
    expect(probe).toEqual({ contentType: 'image/jpeg', contentLength: 1200 });

    // The probe's own 'error' listener is created in headPinned's scope. Before
    // the change, that listener was the promise's reject and stayed on the
    // request, and the inline lookup closed over the same scope, so a request
    // or socket that outlived the probe kept that scope alive. After the change
    // the lookup is module-level and the listeners are detached, so the
    // original listener can be collected while the request, response, options,
    // and lookup stay reachable.
    expect(errorListener).toBeTypeOf('function');
    const collected = new WeakRef(errorListener as object);
    errorListener = undefined;
    // The mock's call log holds the response callback; node:http does not
    // keep it after 'response' fired. Only the lingering objects stay.
    vi.mocked(http.request).mockClear();

    await new Promise((done) => setImmediate(done));
    gc();
    await new Promise((done) => setImmediate(done));
    gc();
    await new Promise((done) => setImmediate(done));

    expect(collected.deref()).toBeUndefined();
    // node:http uses once() for the response callback; detach also removes
    // it. Only the no-op late-error handler is left on the request.
    expect(lingering.req?.listenerCount('error')).toBe(1);
    expect(lingering.req?.listenerCount('response')).toBe(0);
    expect(lingering.lookup).toBeTypeOf('function');

    const pinned = lingering.lookup as (
      hostname: string,
      options: { all?: boolean } | ((err: null, address: string, family: number) => void),
      callback?: (err: null, address: string | Array<{ address: string; family: number }>, family?: number) => void,
    ) => void;
    const all = vi.fn();
    pinned('cdn.example', { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [{ address: '1.1.1.1', family: 4 }]);
    const one = vi.fn();
    pinned('cdn.example', {}, one);
    expect(one).toHaveBeenCalledWith(null, '1.1.1.1', 4);
  });
});
