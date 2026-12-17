import { describe, it, expect, vi, beforeEach } from 'vitest';

const call = vi.fn();
vi.mock('@/lib/hive/hiveclient', () => ({ default: { database: { call: (...a: unknown[]) => call(...a) } } }));

import { getContentOrNull } from './getContent';
import { describeRpcError } from './rpcError';

const missing = Object.assign(new Error(' category=hivemind'), {
  jse_info: { extension: { assertion_expression: 'Post bob/abc does not exist' } },
});

beforeEach(() => { call.mockReset(); });

describe('getContentOrNull', () => {
  it('returns the post when it exists', async () => {
    call.mockResolvedValue({ author: 'bob', permlink: 'abc' });
    expect(await getContentOrNull('bob', 'abc')).toEqual({ author: 'bob', permlink: 'abc' });
  });
  it('returns null for an empty stub (older nodes)', async () => {
    call.mockResolvedValue({ author: '' });
    expect(await getContentOrNull('bob', 'abc')).toBeNull();
  });
  it('returns null when the node throws "does not exist"', async () => {
    call.mockImplementation(async () => { throw missing; });
    expect(await getContentOrNull('bob', 'abc')).toBeNull();
  });
  it('rethrows other errors', async () => {
    call.mockImplementation(async () => { throw new Error('timeout'); });
    await expect(getContentOrNull('bob', 'abc')).rejects.toThrow('timeout');
  });
});

describe('describeRpcError', () => {
  it('prefers the real reason over dhive\'s category stub', () => {
    expect(describeRpcError(missing)).toBe('Post bob/abc does not exist');
  });
  it('keeps plain messages', () => {
    expect(describeRpcError(new Error('boom'))).toBe('boom');
  });
});
