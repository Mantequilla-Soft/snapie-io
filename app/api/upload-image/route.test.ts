import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { POST } from './route';

const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_CONTENT_LENGTH = MAX_IMAGE_UPLOAD_BYTES + 1024 * 1024;
const API_KEY = 'test-image-key';

const fetchMock = vi.fn();

function imageFile(name = 'photo.png') {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' });
}

function uploadRequest(options: {
  username?: string;
  signature?: string;
  file?: File;
  contentLength?: string;
} = {}) {
  const form = new FormData();
  form.append('file', options.file ?? imageFile());
  if (options.username !== undefined) form.append('username', options.username);
  if (options.signature !== undefined) form.append('signature', options.signature);

  const request = new NextRequest('http://localhost/api/upload-image', {
    method: 'POST',
    body: form,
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

function abortTimeoutImmediately() {
  return vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
    AbortSignal.abort(new DOMException('The operation timed out.', 'TimeoutError')),
  );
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
    abortTimeoutImmediately();
    fetchMock.mockImplementation(hangUntilAborted);
    const request = uploadRequest();

    const res = await POST(request);

    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'Image upload timed out' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://images.3speak.tv/upload');
  });

  it('falls back to 3Speak when the Hive upload times out', async () => {
    let timeoutCalls = 0;
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      timeoutCalls += 1;
      if (timeoutCalls === 1) {
        return AbortSignal.abort(new DOMException('The operation timed out.', 'TimeoutError'));
      }
      return new AbortController().signal;
    });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('https://images.hive.blog/')) {
        return hangUntilAborted(url, init);
      }
      return jsonResponse({ success: true, url: 'https://images.3speak.tv/u/hash.png' });
    });

    const res = await POST(uploadRequest({ username: 'alice', signature: 'sig' }));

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
});
