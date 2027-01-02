import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { POST } from './route';

const API_KEY = 'test-image-key';
const FILE_BYTES = 3 * 1024 * 1024;
const ORIGINAL_FORM_DATA = Request.prototype.formData;

const fetchMock = vi.fn();
const ORIGINAL_API_KEY = process.env.NEXT_PUBLIC_IMAGE_SERVER_API_KEY;

function largePng() {
  return new File([new Uint8Array(FILE_BYTES)], 'photo.png', { type: 'image/png' });
}

function uploadRequest(file: File) {
  const form = new FormData();
  form.append('file', file);
  form.append('username', 'alice');
  form.append('signature', 'sig');
  return new NextRequest('http://localhost/api/upload-image', {
    method: 'POST',
    body: form,
  });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function isHiveUrl(url: unknown) {
  return String(url).startsWith('https://images.hive.blog/');
}

async function collect(gc: () => void) {
  await new Promise((done) => setImmediate(done));
  gc();
  await new Promise((done) => setImmediate(done));
  gc();
  await new Promise((done) => setImmediate(done));
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_IMAGE_SERVER_API_KEY = API_KEY;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  Request.prototype.formData = ORIGINAL_FORM_DATA;
  if (ORIGINAL_API_KEY === undefined) delete process.env.NEXT_PUBLIC_IMAGE_SERVER_API_KEY;
  else process.env.NEXT_PUBLIC_IMAGE_SERVER_API_KEY = ORIGINAL_API_KEY;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /api/upload-image retention', () => {
  it('does not keep the multipart File reachable after a successful Hive upload', async () => {
    // WeakRef the File that formData() returns. That is the object the handler
    // forwards upstream; the File originally appended to FormData is a
    // different instance after multipart parsing.
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    const orig = Request.prototype.formData;
    let file: File | undefined;
    let request: NextRequest | undefined;
    let response: Response | undefined;
    try {
      Request.prototype.formData = async function () {
        const fd = await orig.call(this);
        file = fd.get('file') as File;
        return fd;
      };

      fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
        const body = init?.body;
        if (body instanceof FormData) {
          expect(body.get('file')).toBe(file);
        }
        return jsonResponse({ url: 'https://images.hive.blog/u/hash.png' });
      });

      request = uploadRequest(largePng());
      response = await POST(request);
      expect(response.status).toBe(200);
      expect(file).toBeInstanceOf(File);
      expect(file?.size).toBe(FILE_BYTES);

      const collected = new WeakRef(file!);
      file = undefined;
      request = undefined;
      response = undefined;
      Request.prototype.formData = orig;
      fetchMock.mockReset();
      vi.unstubAllGlobals();

      await collect(gc);
      expect(collected.deref()).toBeUndefined();
    } finally {
      Request.prototype.formData = orig;
    }
  });

  it('does not keep the multipart File reachable after Hive fails and 3Speak fallback succeeds', async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;

    const orig = Request.prototype.formData;
    let file: File | undefined;
    let request: NextRequest | undefined;
    let response: Response | undefined;
    try {
      Request.prototype.formData = async function () {
        const fd = await orig.call(this);
        file = fd.get('file') as File;
        return fd;
      };

      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        const body = init?.body;
        if (isHiveUrl(url)) {
          if (body instanceof FormData) {
            expect(body.get('file')).toBe(file);
          }
          return new Response('hive down', { status: 502 });
        }
        if (body instanceof FormData) {
          expect(body.get('image')).toBe(file);
        }
        return jsonResponse({ success: true, url: 'https://images.3speak.tv/u/hash.png' });
      });

      request = uploadRequest(largePng());
      response = await POST(request);
      expect(response.status).toBe(200);
      expect(file).toBeInstanceOf(File);
      expect(file?.size).toBe(FILE_BYTES);
      expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
        'https://images.hive.blog/alice/sig',
        'https://images.3speak.tv/upload',
      ]);

      const collected = new WeakRef(file!);
      file = undefined;
      request = undefined;
      response = undefined;
      Request.prototype.formData = orig;
      fetchMock.mockReset();
      vi.unstubAllGlobals();

      await collect(gc);
      expect(collected.deref()).toBeUndefined();
    } finally {
      Request.prototype.formData = orig;
    }
  });
});
