import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const ORIGINAL_BASE = process.env.SNAPIE_AUTH_URL;
const ORIGINAL_TIMEOUT = process.env.SNAPIE_AUTH_PROXY_TIMEOUT_MS;

async function loadRoute() {
  vi.resetModules();
  process.env.SNAPIE_AUTH_URL = 'http://auth.example';
  return import('./route');
}

function call(
  handler: (req: NextRequest, props: { params: Promise<{ path: string[] }> }) => Promise<Response>,
  path: string[],
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
) {
  const method = init.method ?? 'GET';
  return handler(
    new NextRequest(`http://127.0.0.1:3310/api/snapie-auth/${path.join('/')}`, {
      method,
      headers: init.headers,
      body: method === 'GET' ? undefined : init.body,
    }),
    { params: Promise.resolve({ path }) },
  );
}

afterEach(() => {
  if (ORIGINAL_BASE === undefined) delete process.env.SNAPIE_AUTH_URL;
  else process.env.SNAPIE_AUTH_URL = ORIGINAL_BASE;
  if (ORIGINAL_TIMEOUT === undefined) delete process.env.SNAPIE_AUTH_PROXY_TIMEOUT_MS;
  else process.env.SNAPIE_AUTH_PROXY_TIMEOUT_MS = ORIGINAL_TIMEOUT;
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('GET /api/snapie-auth/auth/me', () => {
  it('returns a signed-out body when there is no session cookie and does not call upstream', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const cookies = [
      undefined,
      'hive_username=alice',
      'snapieauth_csrf=csrf-token',
      'snapieauth_session=',
      'snapieauth_session_backup=not-the-session',
      'other=snapieauth_session=nope',
    ];

    for (const cookie of cookies) {
      const headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.10' };
      if (cookie) headers.cookie = cookie;
      const res = await call(GET, ['auth', 'me'], { headers });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/json');
      expect(await res.json()).toEqual({ user: null });
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('proxies auth/me when a session cookie is present', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ user: { id: '1' } }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'ratelimit-limit': '30',
        'ratelimit-remaining': '29',
        'ratelimit-reset': '900',
      },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const res = await call(GET, ['auth', 'me'], {
      headers: {
        cookie: 'hive_username=alice; snapieauth_session=session-token; snapieauth_csrf=csrf-token',
        'cf-connecting-ip': '203.0.113.10',
        // Client-chosen chain: must not reach the auth service.
        'x-forwarded-for': '198.51.100.7, 10.0.0.1',
      },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { id: '1' } });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://auth.example/api/auth/me');
    expect(init?.method).toBe('GET');
    const forwarded = init?.headers as Record<string, string>;
    expect(forwarded.Cookie).toBe('snapieauth_session=session-token; snapieauth_csrf=csrf-token');
    expect(forwarded.Cookie).not.toContain('hive_username');
    expect(forwarded['X-Forwarded-For']).toBe('203.0.113.10');
    expect(res.headers.get('ratelimit-limit')).toBe('30');
    expect(res.headers.get('ratelimit-remaining')).toBe('29');
    expect(res.headers.get('ratelimit-reset')).toBe('900');
  });

  it('passes rate-limit and retry-after headers through on a limited response', async () => {
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ error: 'Too many requests, please try again later.' }),
      {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'RateLimit-Limit': '30',
          'RateLimit-Remaining': '0',
          'RateLimit-Reset': '900',
          RateLimit: '30;w=900',
          'Retry-After': '120',
          'x-request-id': 'do-not-forward',
        },
      },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const res = await call(GET, ['auth', 'me'], {
      headers: { cookie: 'snapieauth_session=session-token' },
    });

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'Too many requests, please try again later.' });
    expect(res.headers.get('ratelimit-limit')).toBe('30');
    expect(res.headers.get('ratelimit-remaining')).toBe('0');
    expect(res.headers.get('ratelimit-reset')).toBe('900');
    expect(res.headers.get('ratelimit')).toBe('30;w=900');
    expect(res.headers.get('retry-after')).toBe('120');
    expect(res.headers.get('x-request-id')).toBeNull();
  });
});

describe('other snapie-auth proxy routes', () => {
  it('still proxies public GETs and login when there is no session cookie', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: true, url }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { GET, POST } = await loadRoute();

    const quota = await call(GET, ['quota']);
    expect(quota.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('http://auth.example/api/quota');

    const login = await call(POST, ['auth', 'email', 'login'], {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.c', password: 'secret' }),
    });
    expect(login.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('http://auth.example/api/auth/email/login');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ email: 'a@b.c', password: 'secret' }));
  });
});

const MAX_REQUEST_BODY_BYTES = 256 * 1024;
const MAX_UPSTREAM_BODY_BYTES = 2 * 1024 * 1024;

function postRequest(
  body: BodyInit | null,
  headers: Record<string, string> = {},
) {
  return new NextRequest('http://127.0.0.1:3310/api/snapie-auth/auth/email/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body ?? undefined,
    duplex: 'half',
  });
}

describe('snapie-auth proxy limits', () => {
  it('rejects an oversized request Content-Length without calling upstream', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await loadRoute();

    const res = await POST(
      postRequest('{"email":"a@b.c"}', { 'content-length': String(MAX_REQUEST_BODY_BYTES + 1) }),
      { params: Promise.resolve({ path: ['auth', 'email', 'login'] }) },
    );

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_large' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an oversized streamed request body without Content-Length', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await loadRoute();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_REQUEST_BODY_BYTES));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });

    const res = await POST(postRequest(stream), {
      params: Promise.resolve({ path: ['auth', 'email', 'login'] }),
    });

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_large' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards a maximum-size comment broadcast unchanged', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await loadRoute();

    // 64,000 UTF-16 code units mixing multi-byte UTF-8 (emoji, CJK) with
    // characters that JSON.stringify escapes (quotes, backslashes, newlines).
    // The unit is 20 UTF-16 code units, so 3,200 repeats land exactly on 64,000.
    const unit = '😀漢字 "quote" \\ back\n';
    const body = unit.repeat(3_200);
    expect(body.length).toBe(64_000);
    expect(body).toContain('😀');
    expect(body).toContain('漢');
    expect(body).toContain('"');
    expect(body).toContain('\n');

    const payload = JSON.stringify({
      op: [
        'comment',
        {
          parent_author: '',
          parent_permlink: 'hive-100001',
          author: 'alice',
          permlink: 'long-post',
          title: 'T'.repeat(255),
          body,
          json_metadata: JSON.stringify({
            app: 'snapie/1.0',
            format: 'markdown',
            tags: ['snapie', 'test'],
            image: ['https://example.com/image.png'],
            description: 'A long post with "quotes" and 漢字 😀',
          }),
        },
      ],
    });
    const payloadBytes = new TextEncoder().encode(payload);
    expect(payloadBytes.byteLength).toBeGreaterThan(80 * 1024);
    expect(payloadBytes.byteLength).toBeLessThan(MAX_REQUEST_BODY_BYTES);

    const res = await POST(
      new NextRequest('http://127.0.0.1:3310/api/snapie-auth/hive/broadcast', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(payloadBytes.byteLength),
          cookie: 'snapieauth_session=session-token; snapieauth_csrf=csrf-token',
        },
        body: payloadBytes,
      }),
      { params: Promise.resolve({ path: ['hive', 'broadcast'] }) },
    );

    expect(res.status).not.toBe(413);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://auth.example/api/hive/broadcast');
    expect(init?.method).toBe('POST');
    const forwarded = init?.body;
    const forwardedBytes = typeof forwarded === 'string'
      ? new TextEncoder().encode(forwarded)
      : new Uint8Array(await new Response(forwarded as BodyInit).arrayBuffer());
    expect(forwardedBytes).toEqual(payloadBytes);
  });

  it('forwards a normal POST body unchanged', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await loadRoute();

    const payload = JSON.stringify({ email: 'a@b.c', password: 'secret' });
    const res = await call(POST, ['auth', 'email', 'login'], {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1]?.body).toBe(payload);
  });

  it('returns 504 when the upstream response body hangs past the timeout', async () => {
    process.env.SNAPIE_AUTH_PROXY_TIMEOUT_MS = '50';
    let cancelled = false;
    const hanging = new ReadableStream<Uint8Array>({
      start() {},
      cancel() {
        cancelled = true;
      },
    });
    const fetchMock = vi.fn(async () => new Response(hanging, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const started = Date.now();
    const res = await call(GET, ['quota']);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'proxy_upstream_timeout' });
    expect(cancelled).toBe(true);
  }, 2000);

  it('returns 504 when the upstream fetch itself hangs until abort', async () => {
    process.env.SNAPIE_AUTH_PROXY_TIMEOUT_MS = '50';
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      const signal = init?.signal;
      const fail = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
      if (!signal) return;
      if (signal.aborted) {
        fail();
        return;
      }
      signal.addEventListener('abort', fail, { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const started = Date.now();
    const res = await call(GET, ['quota']);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'proxy_upstream_timeout' });
    expect(fetchMock).toHaveBeenCalledOnce();
  }, 2000);

  it('returns 502 and cancels the stream when the upstream body exceeds the cap', async () => {
    let cancelled = false;
    const oversized = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_UPSTREAM_BODY_BYTES + 1));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchMock = vi.fn(async () => new Response(oversized, {
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const res = await call(GET, ['quota']);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'proxy_upstream_response_too_large' });
    expect(cancelled).toBe(true);
  });

  it('returns 502 and cancels when the upstream Content-Length exceeds the cap', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('tiny'));
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchMock = vi.fn(async () => new Response(body, {
      status: 200,
      headers: {
        'content-type': 'text/plain',
        'content-length': String(MAX_UPSTREAM_BODY_BYTES + 1),
      },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const res = await call(GET, ['quota']);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'proxy_upstream_response_too_large' });
    expect(cancelled).toBe(true);
  });

  it('aborts the upstream fetch when the client disconnects', async () => {
    const client = new AbortController();
    let upstreamSignal: AbortSignal | undefined;
    let cancelled = false;
    let started!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      started = resolve;
    });

    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      upstreamSignal = init?.signal ?? undefined;
      started();
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        const fail = () => {
          cancelled = true;
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        };
        if (!signal) return;
        if (signal.aborted) {
          fail();
          return;
        }
        signal.addEventListener('abort', fail, { once: true });
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await loadRoute();

    const pending = GET(
      new NextRequest('http://127.0.0.1:3310/api/snapie-auth/quota', {
        method: 'GET',
        signal: client.signal,
      }),
      { params: Promise.resolve({ path: ['quota'] }) },
    );

    await fetchStarted;
    client.abort();
    const res = await pending;

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(upstreamSignal?.aborted).toBe(true);
    expect(cancelled).toBe(true);
    expect(res.status).toBe(499);
  });
});
