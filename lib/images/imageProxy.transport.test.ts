import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { fetchProxiedImage, ImageProxyError } from './imageProxy';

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

const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

type Script = {
  status?: number;
  headers?: Record<string, string | string[] | undefined>;
  chunks?: Buffer[];
  error?: Error;
  mode?: 'body' | 'redirect' | 'destroy-length';
};

function scriptResponse(script: Script) {
  const res = new EventEmitter() as EventEmitter & {
    statusCode: number;
    headers: Record<string, string | string[] | undefined>;
    resume: () => void;
    destroy: () => void;
  };
  res.statusCode = script.status ?? 200;
  res.headers = script.headers ?? { 'content-type': 'image/jpeg', 'content-length': String(JPEG.length) };
  res.destroy = vi.fn();
  res.resume = () => {
    queueMicrotask(() => res.emit('end'));
  };
  queueMicrotask(() => {
    if (script.mode === 'destroy-length') return;
    if ((script.status ?? 200) >= 300 && (script.status ?? 200) < 400) return;
    for (const chunk of script.chunks ?? [JPEG]) res.emit('data', chunk);
    res.emit('end');
  });
  return res;
}

function install(request: ReturnType<typeof vi.fn>, script: Script | ((url: URL) => Script)) {
  request.mockImplementation((target: URL, options: { lookup?: Function; signal?: AbortSignal }, cb: (res: EventEmitter) => void) => {
    const req = new EventEmitter() as EventEmitter & {
      end: () => void;
      destroy: (err?: Error) => void;
      setTimeout: (ms: number, fn: () => void) => void;
    };
    let timeout: (() => void) | undefined;
    req.setTimeout = (_ms, fn) => {
      timeout = fn;
    };
    req.destroy = (err?: Error) => {
      if (err) req.emit('error', err);
    };
    req.end = () => {
      const resolved = typeof script === 'function' ? script(target) : script;
      (req as EventEmitter & { timeout?: () => void }).timeout = timeout;
      if (resolved.error) {
        req.emit('error', resolved.error);
        return;
      }
      const captured = options.lookup;
      if (captured) {
        captured('ignored', { all: true }, () => undefined);
        captured('ignored', {}, () => undefined);
        captured('ignored', () => undefined);
        captured('ignored', {});
      }
      cb(scriptResponse(resolved));
    };
    return req;
  });
}

beforeEach(() => {
  vi.mocked(lookup).mockReset();
  vi.mocked(http.request).mockReset();
  vi.mocked(https.request).mockReset();
  vi.mocked(lookup).mockResolvedValue([{ address: '1.1.1.1', family: 4 }] as never);
});

describe('default image proxy transport', () => {
  it('fetches a public http image and pins the socket lookup', async () => {
    install(http.request as never, { status: 200 });
    const image = await fetchProxiedImage('http://cdn.example/a.jpg');
    expect(image.contentType).toBe('image/jpeg');
    expect(image.body.equals(JPEG)).toBe(true);
    expect(lookup).toHaveBeenCalledWith('cdn.example', { all: true, verbatim: true });
  });

  it('follows one redirect and reads an array location header', async () => {
    let calls = 0;
    install(https.request as never, () => {
      calls += 1;
      if (calls === 1) {
        return {
          status: 302,
          headers: { location: ['/b.jpg'], 'content-type': 'text/plain' },
          mode: 'redirect',
        };
      }
      return { status: 200 };
    });
    const image = await fetchProxiedImage('https://cdn.example/a.jpg');
    expect(image.contentType).toBe('image/jpeg');
    expect(https.request).toHaveBeenCalledTimes(2);
  });

  it('rejects a private DNS answer, an empty answer, and a lookup failure', async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: '10.0.0.8', family: 4 }] as never);
    await expect(fetchProxiedImage('https://blocked.example/a.jpg')).rejects.toMatchObject({ code: 'blocked-resolved-ip' });

    vi.mocked(lookup).mockResolvedValueOnce([] as never);
    await expect(fetchProxiedImage('https://empty.example/a.jpg')).rejects.toMatchObject({ code: 'dns-empty' });

    vi.mocked(lookup).mockRejectedValueOnce(new Error('ENOTFOUND'));
    await expect(fetchProxiedImage('https://nx.example/a.jpg')).rejects.toMatchObject({ code: 'dns-failed' });
  });

  it('turns a socket error and an abort into proxy errors', async () => {
    install(http.request as never, { error: new Error('ECONNRESET') });
    await expect(fetchProxiedImage('http://cdn.example/down.jpg')).rejects.toMatchObject({ code: 'upstream-error' });

    install(http.request as never, { error: Object.assign(new Error('aborted'), { name: 'AbortError' }) });
    await expect(fetchProxiedImage('http://cdn.example/abort.jpg')).rejects.toMatchObject({ code: 'timeout' });

    install(http.request as never, { error: new ImageProxyError(504, 'timeout') });
    await expect(fetchProxiedImage('http://cdn.example/already.jpg')).rejects.toMatchObject({ code: 'timeout' });
  });

  it('rejects an oversized declared length before reading the body', async () => {
    install(http.request as never, {
      status: 200,
      headers: { 'content-type': 'image/jpeg', 'content-length': String(11 * 1024 * 1024) },
      mode: 'destroy-length',
    });
    await expect(fetchProxiedImage('http://cdn.example/huge.jpg')).rejects.toMatchObject({ code: 'too-large' });
  });

  it('rejects a body that grows past the size cap', async () => {
    const chunk = Buffer.alloc(6 * 1024 * 1024);
    install(http.request as never, {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
      chunks: [chunk, chunk],
    });
    await expect(fetchProxiedImage('http://cdn.example/stream.jpg')).rejects.toMatchObject({ code: 'too-large' });
  });

  it('maps the request timeout callback to a timeout error', async () => {
    vi.mocked(http.request).mockImplementation((() => {
      const req = new EventEmitter() as EventEmitter & {
        end: () => void;
        destroy: (err?: Error) => void;
        setTimeout: (ms: number, fn: () => void) => void;
      };
      let timeout: (() => void) | undefined;
      req.destroy = (err?: Error) => {
        if (err) req.emit('error', err);
      };
      req.setTimeout = (_ms, fn) => {
        timeout = fn;
      };
      req.end = () => timeout?.();
      return req;
    }) as never);
    await expect(fetchProxiedImage('http://cdn.example/slow.jpg')).rejects.toMatchObject({ code: 'timeout' });
  });

  it('does not keep the image reachable from a request or socket that outlives the fetch', async () => {
    // In production a finished request's socket can stay reachable for a
    // while (from timers, and from the stack of an error React keeps per
    // render). Keep the same objects alive here: the request, the response
    // and the socket's pinned lookup. The image must still be collectable.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    // Over the 4 MB proxy cache limit, so the shared cache does not keep it.
    const body = Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]);
    const lingering: { lookup?: unknown; req?: EventEmitter; res?: EventEmitter } = {};
    vi.mocked(http.request).mockImplementation(((
      _target: URL,
      options: { lookup?: unknown },
      cb: (res: EventEmitter) => void,
    ) => {
      // Like node:http: setTimeout and the response callback are listeners.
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
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          destroy: () => void;
          resume: () => void;
        };
        res.statusCode = 200;
        res.headers = { 'content-type': 'image/jpeg', 'content-length': String(body.length) };
        res.destroy = () => undefined;
        res.resume = () => undefined;
        lingering.req = req;
        lingering.res = res;
        queueMicrotask(() => {
          req.emit('response', res);
          res.emit('data', body.subarray(0, 1024 * 1024));
          res.emit('data', body.subarray(1024 * 1024));
          res.emit('end');
        });
      };
      lingering.lookup = options.lookup;
      return req;
    }) as never);

    let image: Awaited<ReturnType<typeof fetchProxiedImage>> | undefined =
      await fetchProxiedImage('http://cdn.example/large.jpg');
    expect(image.body.length).toBe(body.length);
    const collected = new WeakRef(image.body);
    image = undefined;
    // The mock's call log holds the response callback; node:http does not
    // keep it after 'response' fired. Only the lingering objects stay.
    vi.mocked(http.request).mockClear();

    // A WeakRef target survives the job that created it; collect after it.
    await new Promise((done) => setImmediate(done));
    gc();
    await new Promise((done) => setImmediate(done));

    expect(collected.deref()).toBeUndefined();
    // Only the no-op late-error handler is left on the lingering objects.
    expect(lingering.req?.listenerCount('error')).toBe(1);
    expect(lingering.req?.listenerCount('timeout')).toBe(0);
    expect(lingering.res?.listenerCount('data')).toBe(0);
    expect(lingering.res?.listenerCount('end')).toBe(0);
    expect(lingering.lookup).toBeTypeOf('function');
  });
});
