import { NextResponse } from 'next/server';
import { withChatAuth } from '@/lib/chat/auth';
import { mutedAccountsManager } from '@/lib/hive/muted-accounts';

/**
 * Mints a short-lived whisper.3speak.tv token for a signed-in Hive user.
 *
 * The secret `sk_` key never leaves the server; the browser uploads audio
 * straight to whisper.3speak.tv with the `tok_` this returns. Auth is the
 * Hive-signed session JWT (withChatAuth), so a bare curl can't mint tokens.
 */

const WHISPER_URL = process.env.WHISPER_URL || 'https://whisper.3speak.tv';
const TOKEN_TTL_SECONDS = 600; // service max; the client caches and reuses it
const RATE_LIMIT = 20; // mints per user per window; one token covers 10 minutes
const RATE_WINDOW_MS = 60 * 60_000;

// In-memory, per instance — resets on restart. Good enough to stop one
// account hammering the route; the whisper service enforces its own limits.
const mints = new Map<string, { count: number; resetAt: number }>();

function allowMint(username: string): boolean {
  const now = Date.now();
  if (mints.size > 5000) {
    for (const [name, e] of mints) if (now > e.resetAt) mints.delete(name);
  }
  const entry = mints.get(username);
  if (!entry || now > entry.resetAt) {
    mints.set(username, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count++;
  return true;
}

export const POST = withChatAuth(async (_req, { username }) => {
  const apiKey = process.env.WHISPER_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: 'Whisper is not configured.' }, { status: 503 });
  }
  // `~` ids are ButrAuth warm-up identities, not Hive accounts.
  if (username.startsWith('~') || (await mutedAccountsManager.isMuted(username))) {
    return NextResponse.json({ error: 'Whisper is not available for this account.' }, { status: 403 });
  }
  if (!allowMint(username)) {
    return NextResponse.json({ error: 'Too many Whisper sessions. Try again later.' }, { status: 429 });
  }

  try {
    const res = await fetch(`${WHISPER_URL}/v1/tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TOKEN_TTL_SECONDS }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error('[whisper-token] mint failed:', res.status, await res.text().catch(() => ''));
      return NextResponse.json({ error: 'Could not start Whisper.' }, { status: 502 });
    }
    const { token, expires_at } = (await res.json()) as { token: string; expires_at: number };
    return NextResponse.json({ token, expires_at });
  } catch (err) {
    console.error('[whisper-token] mint error:', err);
    return NextResponse.json({ error: 'Could not start Whisper.' }, { status: 502 });
  }
});
