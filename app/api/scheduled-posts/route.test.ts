import { describe, it, expect, vi, beforeEach } from 'vitest';

const createScheduledPost = vi.fn();
vi.mock('@/lib/chat/auth', () => ({
  withChatAuth: (h: (req: Request, ctx: { username: string }) => Promise<Response>) => (req: Request) => h(req, { username: 'alice' }),
}));
vi.mock('@/lib/scheduledPosts/service', () => ({
  createScheduledPost: (...a: unknown[]) => createScheduledPost(...a),
  listScheduledPosts: vi.fn(),
}));

import { POST } from './route';

const post = (raw: string) =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://x/api/scheduled-posts', { method: 'POST', body: raw }),
  );

beforeEach(() => { createScheduledPost.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });

describe('POST /api/scheduled-posts', () => {
  it.each(['null', '[]', '"text"', '5'])('answers 400 invalid_body for JSON %s', async raw => {
    const r = await post(raw);
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'invalid_body' });
    expect(createScheduledPost).not.toHaveBeenCalled();
  });
  it('answers 400 invalid_json for unparseable input', async () => {
    expect((await post('{')).status).toBe(400);
  });
  it('passes an object body to the service', async () => {
    createScheduledPost.mockResolvedValue({ status: 'invalid', error: 'invalid_operations' });
    expect((await post('{}')).status).toBe(400);
    expect(createScheduledPost).toHaveBeenCalledWith('alice', {});
  });
});
