import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const getPageMock = vi.fn();
const getFreshPageMock = vi.fn();
vi.mock('@/lib/hive/publicCommunityFeed', () => ({
  getPublicCommunityPage: (...args: unknown[]) => getPageMock(...args),
  getFreshPublicCommunityPage: (...args: unknown[]) => getFreshPageMock(...args),
}));

import { GET } from './route';

const PAGE = { comments: [], hasMore: true, cursor: { permlink: 'c3', date: '2026-08-29T01:00:00' } };

function call(query = '') {
  return GET(new NextRequest(new URL(`/api/feed/community${query}`, 'http://127.0.0.1:3310')));
}

beforeEach(() => { getPageMock.mockReset(); getFreshPageMock.mockReset(); });

describe('GET /api/feed/community', () => {
  it('returns the first page with a short shared cache', async () => {
    getPageMock.mockResolvedValue(PAGE);
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=30, stale-while-revalidate=60');
    expect(await res.json()).toEqual(PAGE);
    expect(getPageMock).toHaveBeenCalledWith(null);
  });

  it('passes a cursor through', async () => {
    getPageMock.mockResolvedValue(PAGE);
    await call('?permlink=c9&date=2026-08-28T00:00:00');
    expect(getPageMock).toHaveBeenCalledWith({ permlink: 'c9', date: '2026-08-28T00:00:00' });
  });

  it('rejects a malformed or half-given cursor without calling Hive, and does not cache the error', async () => {
    for (const query of ['?permlink=C9 bad&date=2026-08-28T00:00:00', '?permlink=c9', '?date=2026-08-28T00:00:00', '?permlink=c9&date=yesterday']) {
      const res = await call(query);
      expect(res.status).toBe(400);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(getPageMock).not.toHaveBeenCalled();
  });

  it('walks a fresh first page for fresh=1, and no cache may keep it', async () => {
    getFreshPageMock.mockResolvedValue(PAGE);
    const res = await call('?fresh=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual(PAGE);
    expect(getFreshPageMock).toHaveBeenCalledTimes(1);
    expect(getPageMock).not.toHaveBeenCalled();
  });

  it('ignores fresh on a cursor page', async () => {
    getPageMock.mockResolvedValue(PAGE);
    await call('?fresh=1&permlink=c9&date=2026-08-28T00:00:00');
    expect(getFreshPageMock).not.toHaveBeenCalled();
    expect(getPageMock).toHaveBeenCalledWith({ permlink: 'c9', date: '2026-08-28T00:00:00' });
  });

  it('never caches a failure', async () => {
    getPageMock.mockImplementation(async () => { throw new Error('node down'); });
    const res = await call();
    expect(res.status).toBe(502);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
