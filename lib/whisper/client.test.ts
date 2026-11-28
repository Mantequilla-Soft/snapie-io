import { beforeEach, describe, expect, it, vi } from 'vitest';

const authFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/points/client', () => ({ authenticatedFetch: authFetch }));

import { __resetWhisperTokenCache, transcribe } from './client';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn();
let n = 0;

beforeEach(() => {
  __resetWhisperTokenCache();
  n = 0;
  authFetch.mockReset();
  authFetch.mockImplementation(async () => json({ token: `tok_${++n}`, expires_at: Date.now() / 1000 + 600 }));
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

const blob = new Blob(['x'], { type: 'audio/webm;codecs=opus' });

describe('whisper client', () => {
  it('uploads with the token and the real extension', async () => {
    fetchMock.mockResolvedValue(json({ text: ' Hola mundo ' }));
    expect(await transcribe('alice', blob, { prompt: 'Hive' })).toBe('Hola mundo');
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer tok_1');
    expect((init.body as FormData).get('prompt')).toBe('Hive');
    expect(((init.body as FormData).get('file') as File).name).toBe('whisper.webm');
  });

  it('reuses a cached token across calls', async () => {
    fetchMock.mockImplementation(async () => json({ text: 'a' }));
    await transcribe('alice', blob);
    await transcribe('alice', blob);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it('mints a fresh token once on 401', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 401)).mockResolvedValueOnce(json({ text: 'ok' }));
    expect(await transcribe('alice', blob)).toBe('ok');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer tok_2');
  });

  it('surfaces a declined signature', async () => {
    authFetch.mockResolvedValue(null);
    await expect(transcribe('alice', blob)).rejects.toThrow(/signature/);
  });

  it('reports the service error message', async () => {
    fetchMock.mockResolvedValue(json({ error: { message: 'Audio could not be decoded', code: 400 } }, 400));
    await expect(transcribe('alice', blob)).rejects.toThrow('Audio could not be decoded');
  });
});

describe('whisper client timeout', () => {
  it('turns a stalled request into a readable error', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('t', 'TimeoutError')));
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => {
      init.signal?.throwIfAborted();
      return json({ text: 'never' });
    });
    await expect(transcribe('alice', blob)).rejects.toThrow(/took too long/);
    vi.restoreAllMocks();
  });
});
