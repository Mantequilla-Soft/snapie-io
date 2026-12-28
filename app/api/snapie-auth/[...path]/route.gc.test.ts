import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

const ORIGINAL_BASE = process.env.SNAPIE_AUTH_URL;
const REAL_UINT8ARRAY = globalThis.Uint8Array;
const REAL_ARRAYBUFFER = globalThis.ArrayBuffer;
// Below the ~100 KiB request body so concatChunks' request copy is tracked.
// The request body cap is 256 KiB; keep the body well under that.
const THRESHOLD = 64 * 1024;
const UPSTREAM_BYTES = 1024 * 1024;
const REQUEST_JSON_BYTES = 100 * 1024;
const MAX_REQUEST_BODY_BYTES = 256 * 1024;

async function loadRoute() {
  vi.resetModules();
  process.env.SNAPIE_AUTH_URL = 'http://auth.example';
  return import('./route');
}

async function collect(gc: () => void) {
  await new Promise((done) => setImmediate(done));
  gc();
  await new Promise((done) => setImmediate(done));
  gc();
  await new Promise((done) => setImmediate(done));
}

function restoreAllocGlobals() {
  globalThis.Uint8Array = REAL_UINT8ARRAY;
  globalThis.ArrayBuffer = REAL_ARRAYBUFFER;
}

function installAllocProxies(madeU8: Uint8Array[], madeAB: ArrayBuffer[]) {
  globalThis.Uint8Array = new Proxy(REAL_UINT8ARRAY, {
    construct(t, a, nt) {
      const o = Reflect.construct(t, a, nt);
      if (typeof a[0] === 'number' && a[0] > THRESHOLD) madeU8.push(o);
      return o;
    },
  }) as Uint8ArrayConstructor;
  globalThis.ArrayBuffer = new Proxy(REAL_ARRAYBUFFER, {
    construct(t, a, nt) {
      const o = Reflect.construct(t, a, nt);
      if (typeof a[0] === 'number' && a[0] > THRESHOLD) madeAB.push(o);
      return o;
    },
  }) as ArrayBufferConstructor;
  return restoreAllocGlobals;
}

function byteLengths(buffers: Array<{ byteLength: number }>) {
  return buffers.map((buffer) => buffer.byteLength);
}

afterEach(() => {
  restoreAllocGlobals();
  if (ORIGINAL_BASE === undefined) delete process.env.SNAPIE_AUTH_URL;
  else process.env.SNAPIE_AUTH_URL = ORIGINAL_BASE;
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('snapie-auth proxy retention', () => {
  it('does not keep request, upstream, concat, or response buffers after POST', async () => {
    // A WeakRef on only the stream chunks would still collect if the route
    // retained concatChunks' copies or the `payload` ArrayBuffer the route
    // passes to NextResponse. Track those allocations as well. Source chunks
    // are created before the proxies are installed so they are not in the
    // allocation lists; they are also excluded by identity.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    const json = JSON.stringify({ payload: 'x'.repeat(REQUEST_JSON_BYTES) });
    let requestChunk: Uint8Array | undefined = new TextEncoder().encode(json);
    expect(requestChunk.byteLength).toBeGreaterThan(THRESHOLD);
    expect(requestChunk.byteLength).toBeLessThan(MAX_REQUEST_BODY_BYTES);
    const requestBytes = requestChunk.byteLength;

    let upstreamChunk: Uint8Array | undefined = new Uint8Array(UPSTREAM_BYTES);
    upstreamChunk.fill(3);

    const fetchMock = vi.fn();
    fetchMock.mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(upstreamChunk!);
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { POST } = await loadRoute();

    let body: ReadableStream<Uint8Array> | undefined = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(requestChunk!);
        controller.close();
      },
    });
    let request: NextRequest | undefined = new NextRequest(
      'http://127.0.0.1:3310/api/snapie-auth/broadcast',
      {
        method: 'POST',
        body,
        duplex: 'half',
        headers: {
          cookie: 'snapieauth_session=abc',
          'content-type': 'application/json',
        },
      },
    );

    const madeU8: Uint8Array[] = [];
    const madeAB: ArrayBuffer[] = [];
    const restore = installAllocProxies(madeU8, madeAB);

    let response: Response | undefined;
    let text: string | undefined;
    try {
      response = await POST(request, { params: Promise.resolve({ path: ['broadcast'] }) });
    } finally {
      restore();
    }

    expect(response.status).toBe(200);
    text = await response.text();
    expect(text.length).toBe(UPSTREAM_BYTES);
    text = undefined;

    const trackedU8 = madeU8.filter((alloc) => alloc !== requestChunk && alloc !== upstreamChunk);
    const requestConcatCopies = trackedU8.filter((alloc) => alloc.byteLength === requestBytes);
    const upstreamConcatCopies = trackedU8.filter((alloc) => alloc.byteLength === UPSTREAM_BYTES);
    const incidentalU8 = trackedU8.filter(
      (alloc) => alloc.byteLength !== requestBytes && alloc.byteLength !== UPSTREAM_BYTES,
    );
    expect(requestConcatCopies, `tracked Uint8Array lengths: ${byteLengths(trackedU8)}`).toHaveLength(1);
    expect(upstreamConcatCopies, `tracked Uint8Array lengths: ${byteLengths(trackedU8)}`).toHaveLength(1);
    expect(incidentalU8.map((alloc) => alloc.byteLength)).toEqual([]);

    const trackedAB = madeAB.filter((alloc) => alloc.byteLength === UPSTREAM_BYTES);
    const incidentalAB = madeAB.filter((alloc) => alloc.byteLength !== UPSTREAM_BYTES);
    // The tracked ArrayBuffer is the `payload` the route passes to NextResponse.
    expect(trackedAB, `tracked ArrayBuffer lengths: ${byteLengths(madeAB)}`).toHaveLength(1);
    expect(incidentalAB.map((alloc) => alloc.byteLength)).toEqual([]);

    let requestConcatCopy: Uint8Array | undefined = requestConcatCopies[0];
    let concatCopy: Uint8Array | undefined = upstreamConcatCopies[0];
    let responsePayload: ArrayBuffer | undefined = trackedAB[0];

    const requestRef = new WeakRef(requestChunk!);
    const requestConcatRef = new WeakRef(requestConcatCopy);
    const upstreamRef = new WeakRef(upstreamChunk!);
    const concatRef = new WeakRef(concatCopy);
    const payloadRef = new WeakRef(responsePayload);

    requestChunk = undefined;
    upstreamChunk = undefined;
    requestConcatCopy = undefined;
    concatCopy = undefined;
    responsePayload = undefined;
    madeU8.length = 0;
    madeAB.length = 0;
    trackedU8.length = 0;
    requestConcatCopies.length = 0;
    upstreamConcatCopies.length = 0;
    incidentalU8.length = 0;
    trackedAB.length = 0;
    incidentalAB.length = 0;
    body = undefined;
    request = undefined;
    response = undefined;
    fetchMock.mockReset();
    vi.unstubAllGlobals();

    await collect(gc);

    expect(requestRef.deref()).toBeUndefined();
    expect(requestConcatRef.deref()).toBeUndefined();
    expect(upstreamRef.deref()).toBeUndefined();
    expect(concatRef.deref()).toBeUndefined();
    expect(payloadRef.deref()).toBeUndefined();
  });

  it('does not keep upstream, concat, or response buffers after GET', async () => {
    // GET has no request body. Track concatChunks' upstream copy and the
    // `payload` ArrayBuffer the route passes to NextResponse. The source
    // upstream chunk is created before the proxies are installed.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    let upstreamChunk: Uint8Array | undefined = new Uint8Array(UPSTREAM_BYTES);
    upstreamChunk.fill(3);

    const fetchMock = vi.fn();
    fetchMock.mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(upstreamChunk!);
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { GET } = await loadRoute();

    let request: NextRequest | undefined = new NextRequest(
      'http://127.0.0.1:3310/api/snapie-auth/broadcast',
      {
        method: 'GET',
        headers: { cookie: 'snapieauth_session=abc' },
      },
    );

    const madeU8: Uint8Array[] = [];
    const madeAB: ArrayBuffer[] = [];
    const restore = installAllocProxies(madeU8, madeAB);

    let response: Response | undefined;
    let text: string | undefined;
    try {
      response = await GET(request, { params: Promise.resolve({ path: ['broadcast'] }) });
    } finally {
      restore();
    }

    expect(response.status).toBe(200);
    text = await response.text();
    expect(text.length).toBe(UPSTREAM_BYTES);
    text = undefined;

    const trackedU8 = madeU8.filter((alloc) => alloc !== upstreamChunk);
    const upstreamConcatCopies = trackedU8.filter((alloc) => alloc.byteLength === UPSTREAM_BYTES);
    const incidentalU8 = trackedU8.filter((alloc) => alloc.byteLength !== UPSTREAM_BYTES);
    expect(upstreamConcatCopies, `tracked Uint8Array lengths: ${byteLengths(trackedU8)}`).toHaveLength(1);
    expect(incidentalU8.map((alloc) => alloc.byteLength)).toEqual([]);

    const trackedAB = madeAB.filter((alloc) => alloc.byteLength === UPSTREAM_BYTES);
    const incidentalAB = madeAB.filter((alloc) => alloc.byteLength !== UPSTREAM_BYTES);
    // The tracked ArrayBuffer is the `payload` the route passes to NextResponse.
    expect(trackedAB, `tracked ArrayBuffer lengths: ${byteLengths(madeAB)}`).toHaveLength(1);
    expect(incidentalAB.map((alloc) => alloc.byteLength)).toEqual([]);

    let concatCopy: Uint8Array | undefined = upstreamConcatCopies[0];
    let responsePayload: ArrayBuffer | undefined = trackedAB[0];

    const upstreamRef = new WeakRef(upstreamChunk!);
    const concatRef = new WeakRef(concatCopy);
    const payloadRef = new WeakRef(responsePayload);

    upstreamChunk = undefined;
    concatCopy = undefined;
    responsePayload = undefined;
    madeU8.length = 0;
    madeAB.length = 0;
    trackedU8.length = 0;
    upstreamConcatCopies.length = 0;
    incidentalU8.length = 0;
    trackedAB.length = 0;
    incidentalAB.length = 0;
    request = undefined;
    response = undefined;
    fetchMock.mockReset();
    vi.unstubAllGlobals();

    await collect(gc);

    expect(upstreamRef.deref()).toBeUndefined();
    expect(concatRef.deref()).toBeUndefined();
    expect(payloadRef.deref()).toBeUndefined();
  });
});
