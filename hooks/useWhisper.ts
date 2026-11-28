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
        if (alive.current && text) cb.current.onText(text);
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

  /** Starts one recorder on the open stream; resolves with its audio on stop. */
  const startSegment = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const mimeType = pickMimeType();
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    const startedAt = Date.now();
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      if (alive.current && Date.now() - startedAt >= MIN_SEGMENT_MS && chunks.length) {
        enqueue(new Blob(chunks, { type: rec.mimeType }));
      }
      settle();
    };
    rec.start();
    recorderRef.current = rec;
  }, [enqueue, settle]);

  // Must be called straight from a click: the mic prompt needs a user gesture.
  const start = useCallback(async () => {
    if (recorderRef.current) return;
    if (!username) {
      cb.current.onError?.('Log in to use Whisper.');
      return;
    }
    warmWhisperToken(username);
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      cb.current.onError?.('Allow microphone access to use Whisper.');
      return;
    }
    if (!alive.current) return releaseMic();
    failed.current = false;
    checkedStatus.current = false;
    setHint(null);
    startSegment();
    setState('recording');
    // A fresh recorder per piece: MediaRecorder timeslice chunks after the
    // first lack the container header and won't decode on their own.
    rotateTimer.current = setInterval(() => {
      const rec = recorderRef.current;
      if (!rec) return;
      recorderRef.current = null;
      rec.stop();
      startSegment();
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
