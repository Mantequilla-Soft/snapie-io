import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const auth = vi.hoisted(() => ({ username: 'alice' }));
vi.mock('@/lib/chat/auth', () => ({
  withChatAuth: (handler: (req: NextRequest, ctx: { username: string }) => Promise<NextResponse>) =>
    (req: NextRequest) => handler(req, { username: auth.username }),
}));

const muted = vi.hoisted(() => ({ isMuted: vi.fn(async (_u: string) => false) }));
vi.mock('@/lib/hive/muted-accounts', () => ({ mutedAccountsManager: muted }));

import { POST } from './route';

const post = () =>
  (POST as unknown as (r: NextRequest, c: unknown) => Promise<Response>)(
    new NextRequest('http://localhost/api/whisper-token', { method: 'POST' }),
    { params: Promise.resolve({}) },
  );

const fetchMock = vi.fn();

beforeEach(() => {
  process.env.WHISPER_API_KEY = 'sk_test';
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ token: 'tok_1', expires_at: 123 }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  muted.isMuted.mockResolvedValue(false);
});
afterEach(() => vi.unstubAllGlobals());

describe('/api/whisper-token', () => {
  it('mints a token with the server key', async () => {
    auth.username = 'alice';
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: 'tok_1', expires_at: 123 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://whisper.3speak.tv/v1/tokens');
    expect(init.headers.Authorization).toBe('Bearer sk_test');
    expect(JSON.parse(init.body)).toEqual({ ttl: 600 });
  });

  it('503s when no key is configured', async () => {
    delete process.env.WHISPER_API_KEY;
    expect((await post()).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses warm-up identities and muted accounts', async () => {
    auth.username = '~guest';
    expect((await post()).status).toBe(403);
    auth.username = 'spammer';
    muted.isMuted.mockResolvedValue(true);
    expect((await post()).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('502s without leaking upstream details', async () => {
    auth.username = 'bob';
    fetchMock.mockResolvedValue(new Response('key revoked', { status: 401 }));
    const res = await post();
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain('revoked');
  });

  it('rate-limits mints per user', async () => {
    auth.username = 'carol';
    for (let i = 0; i < 20; i++) expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
  });
});
