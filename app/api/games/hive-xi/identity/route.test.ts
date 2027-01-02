import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';

const CHAT_SECRET = vi.hoisted(() => (process.env.CHAT_JWT_SECRET = 'test-chat-secret'));
const flags = vi.hoisted(() => ({ hiveXi: true }));
vi.mock('@/lib/db/mongodb', () => ({ connectDB: vi.fn() }));
vi.mock('@/lib/db/models/ChatUser', () => ({ ChatUser: { findOneAndUpdate: vi.fn() } }));
vi.mock('@/lib/hive/hiveclient', () => ({ default: {} }));
vi.mock('@/lib/points/config', () => ({ GAMES_FEATURE_FLAG: true }));
vi.mock('@/lib/games/hiveXi', async (original) => ({
  ...(await original<typeof import('@/lib/games/hiveXi')>()),
  get HIVE_XI_FEATURE_FLAG() { return flags.hiveXi; },
}));

import { signChatJWT } from '@/lib/chat/auth';
import { newGuestPlayer } from '@/lib/games/blocks/auth';
import { POST } from './route';

const SECRET = 'hive-xi-test-secret-that-is-long-enough';
const NONCE = 'nonce-from-hive-xi-backend';
const call = (token: string | null, body: unknown = { nonce: NONCE }) =>
  POST(
    new NextRequest('http://localhost/api/games/hive-xi/identity', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );

beforeEach(() => {
  flags.hiveXi = true;
  vi.stubEnv('HIVE_XI_IDENTITY_SECRET', SECRET);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/games/hive-xi/identity', () => {
  it('signs a 60-second ticket for the session user, ignoring names in the body', async () => {
    const res = await call(signChatJWT('alice'), { nonce: NONCE, username: 'bob', sub: 'bob' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { token } = await res.json();
    const claims = jwt.verify(token, SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    expect(claims).toMatchObject({ iss: 'https://snapie.io', aud: 'hive-xi', sub: 'alice', nonce: NONCE });
    expect(claims.exp! - claims.iat!).toBe(60);
    expect(() => jwt.verify(token, CHAT_SECRET)).toThrow();
  });

  it('gives every ticket its own jti', async () => {
    const jti = async () => (jwt.decode((await (await call(signChatJWT('alice'))).json()).token) as jwt.JwtPayload).jti;
    expect(await jti()).not.toBe(await jti());
  });

  it('rejects a missing session', async () => {
    expect((await call(null)).status).toBe(401);
  });

  it('does not vouch for a Snapie Blocks guest', async () => {
    expect((await call(newGuestPlayer().token)).status).toBe(403);
  });

  it.each([{}, { nonce: 'short' }, { nonce: 'has spaces in the nonce' }, { nonce: 42 }, null])('rejects body %j', async (body) => {
    expect((await call(signChatJWT('alice'), body)).status).toBe(400);
  });

  it.each(['', 'too-short'])('fails closed when the secret is %j', async (secret) => {
    vi.stubEnv('HIVE_XI_IDENTITY_SECRET', secret);
    expect((await call(signChatJWT('alice'))).status).toBe(503);
  });

  it('is off with the feature flag', async () => {
    flags.hiveXi = false;
    expect((await call(signChatJWT('alice'))).status).toBe(404);
  });
});
