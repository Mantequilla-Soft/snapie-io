import { describe, it, expect, vi } from 'vitest';
import crypto from 'crypto';
import { chatEventRecipients, chatWebhookEnabled, notifyChatWebhook, signChatEvent, type ChatEvent } from './webhook';

const env = { CHAT_WEBHOOK_URL: 'https://checker.test/push/chat-event', CHAT_WEBHOOK_SECRET: 's3cret' } as unknown as NodeJS.ProcessEnv;
const event: ChatEvent = {
  kind: 'dm', conversationId: 'dm:alice:bob', conversationName: null, sender: 'alice', senderName: null,
  recipients: ['bob'], messageId: 'm1', at: '2026-12-07T20:00:00.000Z',
};

describe('chatEventRecipients', () => {
  it('drops the sender, anyone who silenced them, empties and repeats', () => {
    expect(chatEventRecipients(['bob', 'alice', '', 'carol', 'bob', 'dave'], 'alice', ['dave'])).toEqual(['bob', 'carol']);
  });
});

describe('notifyChatWebhook', () => {
  it('is off without both the address and the secret', async () => {
    const fetchImpl = vi.fn();
    expect(chatWebhookEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(await notifyChatWebhook(event, { env: { CHAT_WEBHOOK_URL: 'x' } as unknown as NodeJS.ProcessEnv, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('posts the event without any message text, signed over the exact body', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await notifyChatWebhook(event, { env, fetchImpl: fetchImpl as unknown as typeof fetch })).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://checker.test/push/chat-event');
    const body = String(init.body);
    expect(JSON.parse(body)).toEqual(event);
    expect(body).not.toContain('content');
    const expected = `sha256=${crypto.createHmac('sha256', 's3cret').update(body).digest('hex')}`;
    expect((init.headers as Record<string, string>)['X-Snapie-Signature']).toBe(expected);
    expect(signChatEvent(body, 's3cret')).toBe(expected);
  });

  it('never throws when the receiver fails, and sends nothing with no recipients', async () => {
    const failing = vi.fn(async () => { throw new Error('down'); });
    expect(await notifyChatWebhook(event, { env, fetchImpl: failing as unknown as typeof fetch })).toBe(false);
    const fetchImpl = vi.fn();
    expect(await notifyChatWebhook({ ...event, recipients: [] }, { env, fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
