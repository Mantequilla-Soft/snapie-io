'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  WHISPER_VOCAB,
  getWhisperStatus,
  isWhisperSupported,
  pickMimeType,
  transcribe,
  warmWhisperToken,
} from '@/lib/whisper/client';

export type WhisperState = 'idle' | 'recording' | 'transcribing';

interface Options {
  username: string | null | undefined;
  /** Called with each transcribed piece, in the order it was spoken. */
  onText: (text: string) => void;
  onError?: (message: string) => void;
  /** Long dictation is cut into pieces this long so text shows up as you talk.
   *  The model works in 30 s windows, so pieces much shorter than that cost
   *  the same and gain nothing. */
  segmentMs?: number;
  prompt?: string;
}

// Shorter than this is a mis-tap; the service would reject it as undecodable.
const MIN_SEGMENT_MS = 600;

/**
 * Dictation: records the mic and turns speech into text via Whisper. Not to
 * be confused with AudioRecorder, which attaches the audio itself to a post.
 */
export function useWhisper({ username, onText, onError, segmentMs = 45_000, prompt = WHISPER_VOCAB }: Options) {
  const [state, setState] = useState<WhisperState>('idle');
  const [hint, setHint] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const rotateTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const alive = useRef(true);
  const checkedStatus = useRef(false);
  const failed = useRef(false);
  /** Set synchronously while the mic permission prompt is open, so a second
   *  tap can't open a second stream. */
  const starting = useRef(false);
  /** Account a transcript belongs to — checked again when its text lands. */
  const usernameRef = useRef(username);
  usernameRef.current = username;

  // Latest callbacks without re-creating start/stop.
  const cb = useRef({ onText, onError });
  cb.current = { onText, onError };

  useEffect(() => setSupported(isWhisperSupported()), []);

  const releaseMic = useCallback(() => {
    if (rotateTimer.current) clearInterval(rotateTimer.current);
    rotateTimer.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const settle = useCallback(() => {
    if (!alive.current || pending.current > 0 || recorderRef.current) return;
    setState('idle');
    setHint(null);
  }, []);

  const enqueue = useCallback((blob: Blob) => {
    if (!username) return;
    const jobUser = username;
    pending.current++;
    if (!checkedStatus.current) {
      checkedStatus.current = true;
      void getWhisperStatus().then((s) => {
        if (!alive.current) return;
        if (s?.busy && s.estimated_seconds) setHint(`Whisper is busy. About ${s.estimated_seconds}s…`);
        else if (s && !s.accepting) setHint('Whisper is very busy. Retrying for you…');
      });
    }
    // Uploads can run in parallel, but text must land in spoken order.
    const job = transcribe(username, blob, { prompt });
    // Handled in the queue below, possibly after an earlier piece finishes;
    // without this an early failure logs as an unhandled rejection meanwhile.
    job.catch(() => {});
    queue.current = queue.current.then(async () => {
      try {
        const text = await job;
        // Dropped if the account changed while it was in flight: it must not
        // land in a composer that now posts as someone else.
        if (alive.current && text && usernameRef.current === jobUser) cb.current.onText(text);
      } catch (e) {
        // One message per session, not one per segment.
        if (alive.current && !failed.current) {
          failed.current = true;
          cb.current.onError?.(e instanceof Error ? e.message : 'Whisper failed.');
        }
      } finally {
        pending.current--;
        settle();
      }
    });
  }, [username, prompt, settle]);

  /** Ends the session after the recorder stopped or failed on its own (mic
   *  unplugged, permission revoked, recorder refused to start). Text still in
   *  flight is delivered; the pill settles to idle once it lands. */
  const endSession = useCallback(() => {
    recorderRef.current = null;
    releaseMic();
    if (pending.current > 0) setState('transcribing');
    settle();
  }, [releaseMic, settle]);

  /** Starts one recorder on the open stream. False if it couldn't start. */
  const startSegment = useCallback((): boolean => {
    const stream = streamRef.current;
    if (!stream) return false;
    let rec: MediaRecorder;
    try {
      const mimeType = pickMimeType();
      rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      const startedAt = Date.now();
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        if (alive.current && Date.now() - startedAt >= MIN_SEGMENT_MS && chunks.length) {
          enqueue(new Blob(chunks, { type: rec.mimeType }));
        }
        // Still current means nobody asked it to stop: the track ended.
        // (Rotation and stop() clear the ref before calling rec.stop().)
        if (recorderRef.current === rec) endSession();
        else settle();
      };
      rec.start();
    } catch {
      cb.current.onError?.("Whisper couldn't start recording.");
      endSession();
      return false;
    }
    recorderRef.current = rec;
    return true;
  }, [enqueue, settle, endSession]);

  // Must be called straight from a click: the mic prompt needs a user gesture.
  const start = useCallback(async () => {
    if (recorderRef.current || starting.current) return;
    if (!username) {
      cb.current.onError?.('Log in to use Whisper.');
      return;
    }
    starting.current = true;
    warmWhisperToken(username);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      cb.current.onError?.('Allow microphone access to use Whisper.');
      return;
    } finally {
      starting.current = false;
    }
    streamRef.current = stream;
    if (!alive.current || usernameRef.current !== username) return releaseMic();
    failed.current = false;
    checkedStatus.current = false;
    setHint(null);
    if (!startSegment()) return;
    setState('recording');
    // A fresh recorder per piece: MediaRecorder timeslice chunks after the
    // first lack the container header and won't decode on their own.
    rotateTimer.current = setInterval(() => {
      const rec = recorderRef.current;
      if (!rec) return;
      recorderRef.current = null;
      rec.stop();
      startSegment(); // on failure it reports and ends the session itself
    }, segmentMs);
  }, [username, segmentMs, startSegment, releaseMic]);

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    if (rotateTimer.current) clearInterval(rotateTimer.current);
    rotateTimer.current = null;
    setState('transcribing');
    rec.addEventListener('stop', releaseMic, { once: true });
    rec.stop();
  }, [releaseMic]);

  // Switching accounts mid-dictation stops the mic; text already in flight is
  // dropped by the usernameRef check in enqueue.
  useEffect(() => {
    stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username]);

  // Leaving the page mid-recording must turn the mic off and drop late text.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const rec = recorderRef.current;
      recorderRef.current = null;
      if (rec && rec.state !== 'inactive') rec.stop();
      releaseMic();
    };
  }, [releaseMic]);

  return { supported, state, hint, start, stop };
}
