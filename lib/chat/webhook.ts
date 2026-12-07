import crypto from 'crypto';

/**
 * Chat webhook: tells another service who just got a chat message, so it can
 * notify them through its own push (3Speak sends it as a web push from its
 * checker, behind its own "Chat messages" switch).
 *
 * Off unless CHAT_WEBHOOK_URL and CHAT_WEBHOOK_SECRET are both set. The event
 * carries NO message text: only who wrote, to whom, where and when. The body is
 * signed with HMAC-SHA256 under CHAT_WEBHOOK_SECRET (header X-Snapie-Signature:
 * sha256=<hex>), and `at` lets the receiver refuse an old event played again.
 * Fire and forget: a slow or failing receiver never holds up or fails a send.
 *
 * Recipients follow the same rule as FCM push and the unread badge: the DM peer,
 * every member of a private group, and in a public channel only the members a
 * message mentions or replies to; never the sender, never anyone who muted or
 * blocked them.
 */

export type ChatEventKind = 'dm' | 'group' | 'mention';

export interface ChatEvent {
  kind: ChatEventKind;
  conversationId: string;
  /** The group or channel name; null for a DM. */
  conversationName: string | null;
  sender: string;
  /** Shown instead of the id for a warm-up (`~`) sender. */
  senderName: string | null;
  recipients: string[];
  messageId: string;
  /** ISO time the message was written. */
  at: string;
}

const TIMEOUT_MS = 5000;
const MAX_RECIPIENTS = 500;

export function signChatEvent(body: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** The people to tell: no sender, no one who silenced them, no repeats. */
export function chatEventRecipients(candidates: string[], sender: string, silenced: Iterable<string> = []): string[] {
  const quiet = new Set(silenced);
  const out = new Set<string>();
  for (const name of candidates) {
    if (name && name !== sender && !quiet.has(name)) out.add(name);
  }
  return Array.from(out).slice(0, MAX_RECIPIENTS);
}

export function chatWebhookEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.CHAT_WEBHOOK_URL && env.CHAT_WEBHOOK_SECRET);
}

/** Sends one event. Resolves either way; never throws. */
export async function notifyChatWebhook(
  event: ChatEvent,
  { env = process.env, fetchImpl = fetch }: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {}
): Promise<boolean> {
  const url = env.CHAT_WEBHOOK_URL;
  const secret = env.CHAT_WEBHOOK_SECRET;
  if (!url || !secret || !event.recipients.length) return false;
  const body = JSON.stringify(event);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Snapie-Signature': signChatEvent(body, secret) },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}
