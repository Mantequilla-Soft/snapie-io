import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { POST } from './route';

const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_CONTENT_LENGTH = MAX_IMAGE_UPLOAD_BYTES + 1024 * 1024;
const API_KEY = 'test-image-key';
const HIVE_TIMEOUT_MS = 25_000;
const THREE_SPEAK_TIMEOUT_MS = 60_000;

const fetchMock = vi.fn();

function imageFile(name = 'photo.png') {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' });
}

function uploadRequest(options: {
  username?: string;
  signature?: string;
  file?: File;
  contentLength?: string;
  signal?: AbortSignal;
} = {}) {
  const form = new FormData();
  form.append('file', options.file ?? imageFile());
  if (options.username !== undefined) form.append('username', options.username);
  if (options.signature !== undefined) form.append('signature', options.signature);

  const request = new NextRequest('http://localhost/api/upload-image', {
    method: 'POST',
    body: form,
    signal: options.signal,
  });
  if (options.contentLength !== undefined) {
    request.headers.set('content-length', options.contentLength);
  }
  return request;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function hangUntilAborted(_url: string, init?: RequestInit) {
  const signal = init?.signal;
  if (!signal) {
    return new Promise<Response>(() => {});
  }
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<Response>((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

function isHiveUrl(url: unknown) {
  return String(url).startsWith('https://images.hive.blog/');
}

function upstreamSignal(callIndex: number): AbortSignal {
  const signal = (fetchMock.mock.calls[callIndex]?.[1] as RequestInit | undefined)?.signal;
  if (!signal) throw new Error(`fetch call ${callIndex} had no signal`);
  return signal;
}

// Lets pending promise work run without advancing the fake clock.
async function flushUntilFetchCalls(count: number) {
  for (let i = 0; i < 50 && fetchMock.mock.calls.length < count; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(count);
}

function abortListenerCalls(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.filter((call) => call[0] === 'abort');
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_IMAGE_SERVER_API_KEY = API_KEY;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).startsWith('https://images.hive.blog/')) {
      return jsonResponse({ url: 'https://images.hive.blog/u/hash.png' });
    }
    return jsonResponse({ success: true, url: 'https://images.3speak.tv/u/hash.png' });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/api/upload-image', () => {
  it('rejects Content-Length over the cap with 413 without reading the body', async () => {
    const request = uploadRequest({ contentLength: String(MAX_REQUEST_CONTENT_LENGTH + 1) });
    const formDataSpy = vi.spyOn(request, 'formData');

    const res = await POST(request);

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: expect.any(String) });
    expect(formDataSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('proceeds when Content-Length is within the cap', async () => {
    const request = uploadRequest({
      username: 'alice',
      signature: 'sig',
      contentLength: String(MAX_REQUEST_CONTENT_LENGTH),
    });

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, url: 'https://images.hive.blog/u/hash.png' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('proceeds when Content-Length is missing', async () => {
    const request = uploadRequest({ username: 'alice', signature: 'sig' });
    request.headers.delete('content-length');
    expect(request.headers.get('content-length')).toBeNull();

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('proceeds when Content-Length is not a valid number', async () => {
    const request = uploadRequest({
      username: 'alice',
      signature: 'sig',
      contentLength: 'not-a-number',
    });

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uploads through Hive and returns the hosted URL', async () => {
    const request = uploadRequest({ username: 'alice', signature: 'signed' });

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, url: 'https://images.hive.blog/u/hash.png' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://images.hive.blog/alice/signed');
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('percent-encodes Hive username and signature path segments', async () => {
    const username = 'user/name ?#%';
    const signature = 'sig/a?b#c d%';
    const request = uploadRequest({ username, signature });

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://images.hive.blog/${encodeURIComponent(username)}/${encodeURIComponent(signature)}`,
    );
  });

  it('still rejects an oversized file after parsing with 400', async () => {
    const file = new File([new Uint8Array(MAX_IMAGE_UPLOAD_BYTES + 1)], 'big.png', { type: 'image/png' });
    const request = uploadRequest({ file, username: 'alice', signature: 'sig' });

    const res = await POST(request);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: `Image must be between 1 byte and ${MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024)}MB`,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 504 when the 3Speak upload times out', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(hangUntilAborted);
    const request = uploadRequest();

    const pending = POST(request);
    await flushUntilFetchCalls(1);
    const signal = upstreamSignal(0);
    expect(signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(THREE_SPEAK_TIMEOUT_MS);
    const res = await pending;

    expect(signal.aborted).toBe(true);
    expect(signal.reason).toMatchObject({ name: 'TimeoutError' });
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'Image upload timed out' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://images.3speak.tv/upload');
  });

  it('falls back to 3Speak when the Hive upload times out', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (isHiveUrl(url)) {
        return hangUntilAborted(url, init);
      }
      return jsonResponse({ success: true, url: 'https://images.3speak.tv/u/hash.png' });
    });

    const pending = POST(uploadRequest({ username: 'alice', signature: 'sig' }));
    await flushUntilFetchCalls(1);
    const hiveSignal = upstreamSignal(0);
    await vi.advanceTimersByTimeAsync(HIVE_TIMEOUT_MS);
    const res = await pending;

    expect(hiveSignal.aborted).toBe(true);
    expect(hiveSignal.reason).toMatchObject({ name: 'TimeoutError' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      url: 'https://images.3speak.tv/u/hash.png',
      source: '3speak',
    });
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      'https://images.hive.blog/alice/sig',
      'https://images.3speak.tv/upload',
    ]);
  });

  it('consumes a non-OK upstream error body', async () => {
    const hiveError = new Response('hive down', { status: 502 });
    const speakError = new Response('3speak down', { status: 503 });
    fetchMock
      .mockResolvedValueOnce(hiveError)
      .mockResolvedValueOnce(speakError);

    const res = await POST(uploadRequest({ username: 'alice', signature: 'sig' }));

    expect(res.status).toBe(500);
    expect(hiveError.bodyUsed).toBe(true);
    expect(speakError.bodyUsed).toBe(true);
  });

  it('gives Hive a 25s timeout and 3Speak a 60s timeout', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(hangUntilAborted);

    const pending = POST(uploadRequest({ username: 'alice', signature: 'sig' }));
    await flushUntilFetchCalls(1);
    expect(isHiveUrl(fetchMock.mock.calls[0][0])).toBe(true);
    const hiveSignal = upstreamSignal(0);

    await vi.advanceTimersByTimeAsync(HIVE_TIMEOUT_MS - 1);
    expect(hiveSignal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(hiveSignal.aborted).toBe(true);
    expect(hiveSignal.reason).toMatchObject({ name: 'TimeoutError' });

    await flushUntilFetchCalls(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://images.3speak.tv/upload');
    const speakSignal = upstreamSignal(1);

    await vi.advanceTimersByTimeAsync(THREE_SPEAK_TIMEOUT_MS - 1);
    expect(speakSignal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(speakSignal.aborted).toBe(true);
    expect(speakSignal.reason).toMatchObject({ name: 'TimeoutError' });

    const res = await pending;
    expect(res.status).toBe(504);
  });

  describe('upstream signal cleanup', () => {
    async function expectNoLeak(
      request: NextRequest,
      expectedFetchCalls: number,
      expectedStatus: number,
    ) {
      vi.useFakeTimers();
      const baselineTimers = vi.getTimerCount();
      const addSpy = vi.spyOn(request.signal, 'addEventListener');
      const removeSpy = vi.spyOn(request.signal, 'removeEventListener');
      const upstreamImpl = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => unknown;
      const inFlight: { timers: number; listeners: number; removed: number }[] = [];
      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        inFlight.push({
          timers: vi.getTimerCount() - baselineTimers,
          listeners: abortListenerCalls(addSpy).length,
          removed: abortListenerCalls(removeSpy).length,
        });
        return upstreamImpl(url, init);
      });

      const pending = POST(request);
      await flushUntilFetchCalls(1);
      // Let any hung upstream reach its deadline.
      await vi.advanceTimersByTimeAsync(HIVE_TIMEOUT_MS + THREE_SPEAK_TIMEOUT_MS);
      const res = await pending;

      expect(res.status).toBe(expectedStatus);
      expect(fetchMock).toHaveBeenCalledTimes(expectedFetchCalls);
      // Each upstream attempt holds exactly one timer and its own listener,
      // and the previous attempt has already been cleaned up.
      expect(inFlight).toEqual(
        Array.from({ length: expectedFetchCalls }, (_, index) => ({
          timers: 1,
          listeners: index + 1,
          removed: index,
        })),
      );
      expect(vi.getTimerCount()).toBe(baselineTimers);

      const added = abortListenerCalls(addSpy);
      const removed = abortListenerCalls(removeSpy);
      expect(added).toHaveLength(expectedFetchCalls);
      expect(removed).toHaveLength(expectedFetchCalls);
      for (const call of added) {
        expect(call[2]).toEqual({ once: true });
        expect(removed.some((removedCall) => removedCall[1] === call[1])).toBe(true);
      }
    }

    it('clears the timer and client abort listener after a successful Hive upload', async () => {
      const request = uploadRequest({ username: 'alice', signature: 'sig' });
      await expectNoLeak(request, 1, 200);
      expect(upstreamSignal(0).aborted).toBe(false);
    });

    it('clears the timer and client abort listener after a successful 3Speak upload', async () => {
      const request = uploadRequest();
      await expectNoLeak(request, 1, 200);
      expect(upstreamSignal(0).aborted).toBe(false);
    });

    it('clears the timer and client abort listener after failed uploads', async () => {
      fetchMock.mockImplementation(async () => new Response('down', { status: 502 }));
      const request = uploadRequest({ username: 'alice', signature: 'sig' });
      await expectNoLeak(request, 2, 500);
    });

    it('clears the timer and client abort listener after upstream timeouts', async () => {
      fetchMock.mockImplementation(hangUntilAborted);
      const request = uploadRequest({ username: 'alice', signature: 'sig' });
      await expectNoLeak(request, 2, 504);
    });

    it('keeps the deadline active until the upstream response body is read', async () => {
      vi.useFakeTimers();
      const baselineTimers = vi.getTimerCount();
      fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
        const signal = init?.signal as AbortSignal;
        const body = new ReadableStream({
          start(controller) {
            signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          },
        });
        return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
      });
      const request = uploadRequest();
      const removeSpy = vi.spyOn(request.signal, 'removeEventListener');

      const pending = POST(request);
      await flushUntilFetchCalls(1);
      await vi.advanceTimersByTimeAsync(THREE_SPEAK_TIMEOUT_MS - 1);
      expect(vi.getTimerCount()).toBe(baselineTimers + 1);
      expect(abortListenerCalls(removeSpy)).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(1);
      const res = await pending;

      expect(res.status).toBe(504);
      expect(vi.getTimerCount()).toBe(baselineTimers);
      expect(abortListenerCalls(removeSpy)).toHaveLength(1);
    });
  });

  describe('client abort', () => {
    it('forwards a client abort to the upstream fetch signal', async () => {
      vi.useFakeTimers();
      const baselineTimers = vi.getTimerCount();
      fetchMock.mockImplementation(hangUntilAborted);
      const client = new AbortController();
      const request = uploadRequest({ signal: client.signal });

      const pending = POST(request);
      await flushUntilFetchCalls(1);
      const signal = upstreamSignal(0);
      expect(signal.aborted).toBe(false);

      const reason = new DOMException('Client disconnected', 'AbortError');
      client.abort(reason);
      const res = await pending;

      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe(request.signal.reason);
      expect(signal.reason).toMatchObject({ name: 'AbortError' });
      expect(res.status).toBe(500);
      expect(vi.getTimerCount()).toBe(baselineTimers);
    });

    it('aborts the upstream fetch immediately when the client is already aborted', async () => {
      vi.useFakeTimers();
      const baselineTimers = vi.getTimerCount();
      const seenAbortedAtFetch: boolean[] = [];
      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        seenAbortedAtFetch.push(Boolean(init?.signal?.aborted));
        return hangUntilAborted(url, init);
      });
      const client = new AbortController();
      const request = uploadRequest({ username: 'alice', signature: 'sig', signal: client.signal });
      client.abort(new DOMException('Client disconnected', 'AbortError'));
      expect(request.signal.aborted).toBe(true);

      const res = await POST(request);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(seenAbortedAtFetch).toEqual([true, true]);
      expect(upstreamSignal(0).reason).toBe(request.signal.reason);
      expect(upstreamSignal(1).reason).toBe(request.signal.reason);
      expect(upstreamSignal(0).reason).toMatchObject({ name: 'AbortError' });
      expect(res.status).toBe(500);
      expect(vi.getTimerCount()).toBe(baselineTimers);
    });
  });
});
