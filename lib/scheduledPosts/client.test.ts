import { describe, it, expect, vi, beforeEach } from 'vitest';

const authenticatedFetch = vi.fn();
vi.mock('@/lib/points/client', () => ({ authenticatedFetch: (...a: unknown[]) => authenticatedFetch(...a) }));
vi.mock('@/lib/hive/hiveclient', () => ({ default: { database: { getAccounts: vi.fn() } } }));

import { cancelScheduledSnap, listScheduledSnaps } from './client';

const res = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

beforeEach(() => { authenticatedFetch.mockReset(); });

describe('cancelScheduledSnap', () => {
  it('cancelled on 200', async () => {
    authenticatedFetch.mockResolvedValue(res(200));
    expect(await cancelScheduledSnap('alice', 'a')).toBe('cancelled');
  });
  it('conflict only on 409', async () => {
    authenticatedFetch.mockResolvedValue(res(409));
    expect(await cancelScheduledSnap('alice', 'a')).toBe('conflict');
  });
  it('failed on a server error, no session, or a rejected request', async () => {
    authenticatedFetch.mockResolvedValueOnce(res(500));
    expect(await cancelScheduledSnap('alice', 'a')).toBe('failed');
    authenticatedFetch.mockResolvedValueOnce(null);
    expect(await cancelScheduledSnap('alice', 'a')).toBe('failed');
    authenticatedFetch.mockImplementationOnce(async () => { throw new Error('network'); });
    expect(await cancelScheduledSnap('alice', 'a')).toBe('failed');
  });
});

describe('listScheduledSnaps', () => {
  it('returns the posts', async () => {
    authenticatedFetch.mockResolvedValue(res(200, { posts: [{ id: 'a' }] }));
    expect(await listScheduledSnaps('alice')).toEqual([{ id: 'a' }]);
  });
  it('returns null (not a rejection) when the request throws', async () => {
    authenticatedFetch.mockImplementation(async () => { throw new Error('network'); });
    expect(await listScheduledSnaps('alice')).toBeNull();
  });
  it('returns null on a non-2xx response', async () => {
    authenticatedFetch.mockResolvedValue(res(500));
    expect(await listScheduledSnaps('alice')).toBeNull();
  });
});
