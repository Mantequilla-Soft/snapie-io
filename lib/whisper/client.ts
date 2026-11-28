'use client';
import { authenticatedFetch } from '@/lib/points/client';

/**
 * Browser client for whisper.3speak.tv (speech-to-text). Audio goes straight
 * from the browser to the service with a short-lived `tok_` minted by
 * /api/whisper-token; the secret key stays on our server.
 */

const WHISPER_URL = process.env.NEXT_PUBLIC_WHISPER_URL || 'https://whisper.3speak.tv';
const EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
/** Per attempt, covering upload, queue, processing and reading the body. A
 *  45 s piece normally takes 5–15 s; a stuck request must not hold back every
 *  later piece (they're delivered in order) or leave the pill on "Writing…". */
const REQUEST_TIMEOUT_MS = 90_000;

/** Names and jargon the model should spell correctly. */
export const WHISPER_VOCAB = 'Snapie, Hive, HBD, Hive Power, 3Speak, PeakD, Ecency, Keychain, upvote, reblog';

export class WhisperError extends Error {}

let cached: { username: string; token: string; expires_at: number } | null = null;

async function getToken(username: string, forceNew = false): Promise<string> {
  if (!forceNew && cached?.username === username && cached.expires_at - 30 > Date.now() / 1000) {
    return cached.token;
  }
  const res = await authenticatedFetch(username, '/api/whisper-token', { method: 'POST' }, { signTitle: 'Enable Whisper' });
  if (!res) throw new WhisperError('Approve the signature to use Whisper.');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new WhisperError(body.error || "Couldn't start Whisper.");
  }
  const { token, expires_at } = await res.json();
  cached = { username, token, expires_at };
  return token;
}

/** Fetch a token ahead of time so the upload doesn't wait on it. Never throws. */
export function warmWhisperToken(username: string): void {
  getToken(username).catch(() => {});
}

export function isWhisperSupported(): boolean {
  return typeof window !== 'undefined' && !!window.MediaRecorder && !!navigator.mediaDevices?.getUserMedia;
}

export function pickMimeType(): string {
  for (const t of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}

export interface WhisperStatus {
  accepting: boolean;
  busy: boolean;
  estimated_wait_seconds: number | null;
  estimated_seconds: number | null;
}

/** Public queue check. Returns null on any failure — never block on it. */
export async function getWhisperStatus(): Promise<WhisperStatus | null> {
  try {
    const res = await fetch(`${WHISPER_URL}/v1/status`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export async function transcribe(
  username: string,
  blob: Blob,
  { language, prompt }: { language?: string; prompt?: string } = {},
): Promise<string> {
  const ext = EXT[blob.type.split(';')[0]] || 'webm';
  let tokenRetried = false;

  for (let attempt = 0; attempt < 4; attempt++) {
    const form = new FormData();
    form.append('file', blob, `whisper.${ext}`); // the service sniffs format from the extension
    form.append('response_format', 'json');
    if (language) form.append('language', language);
    if (prompt) form.append('prompt', prompt);

    const token = await getToken(username);
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${WHISPER_URL}/v1/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal,
      });
      // The signal also aborts a body read that stalls.
      if (res.ok) return ((await res.json()).text ?? '').trim();
    } catch (e) {
      if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
        throw new WhisperError('Whisper took too long. Try a shorter recording.');
      }
      throw e;
    }

    if (res.status === 401 && !tokenRetried) {
      tokenRetried = true;
      await getToken(username, true);
      continue;
    }
    if (res.status === 429 || res.status === 503) {
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      continue;
    }
    const body = await res.json().catch(() => ({}));
    throw new WhisperError(body.error?.message || `Whisper failed (HTTP ${res.status}).`);
  }
  throw new WhisperError('Whisper is busy right now. Try again in a minute.');
}

/** Test hook: forget the cached token. */
export function __resetWhisperTokenCache(): void {
  cached = null;
}
