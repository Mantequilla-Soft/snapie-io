// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const client = vi.hoisted(() => ({
  transcribe: vi.fn(),
}));
vi.mock('@/lib/whisper/client', () => ({
  WHISPER_VOCAB: '',
  getWhisperStatus: async () => null,
  isWhisperSupported: () => true,
  pickMimeType: () => 'audio/webm',
  transcribe: client.transcribe,
  warmWhisperToken: () => {},
}));

import { useWhisper } from './useWhisper';

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static failNext = false;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  private listeners: (() => void)[] = [];
  constructor() { FakeRecorder.instances.push(this); }
  start() {
    if (FakeRecorder.failNext) { FakeRecorder.failNext = false; throw new Error('NotSupportedError'); }
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio']) });
    this.onstop?.();
    this.listeners.forEach((l) => l());
  }
  addEventListener(_t: string, l: () => void) { this.listeners.push(l); }
}

const trackStop = vi.fn();
let gum: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  FakeRecorder.instances = [];
  FakeRecorder.failNext = false;
  trackStop.mockReset();
  client.transcribe.mockReset();
  gum = vi.fn(async () => ({ getTracks: () => [{ stop: trackStop }] }));
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(username = 'alice') {
  const onText = vi.fn();
  const onError = vi.fn();
  const hook = renderHook((p: { username: string }) => useWhisper({ username: p.username, onText, onError, segmentMs: 1000 }), {
    initialProps: { username },
  });
  return { ...hook, onText, onError };
}

/** Lets a recorded segment pass the too-short-to-be-real filter. */
const speak = async (ms = 700) => { await act(async () => { vi.advanceTimersByTime(ms); }); };
const flush = () => act(async () => { await vi.runOnlyPendingTimersAsync(); });

describe('useWhisper', () => {
  it('opens one mic stream however many times start is tapped while the prompt is open', async () => {
    let grant!: (v: unknown) => void;
    gum.mockImplementation(() => new Promise((r) => { grant = r; }));
    const { result } = setup();
    let a!: Promise<void>, b!: Promise<void>;
    act(() => { a = result.current.start(); b = result.current.start(); });
    await act(async () => { grant({ getTracks: () => [{ stop: trackStop }] }); await Promise.all([a, b]); });
    expect(gum).toHaveBeenCalledTimes(1);
    expect(FakeRecorder.instances).toHaveLength(1);
    expect(result.current.state).toBe('recording');
  });

  it('delivers pieces in spoken order even when a later one finishes first', async () => {
    const resolvers: ((t: string) => void)[] = [];
    client.transcribe.mockImplementation(() => new Promise((r) => resolvers.push(r)));
    const { result, onText } = setup();
    await act(async () => { await result.current.start(); });
    await speak(1000); // rotation: first piece off to transcribe
    await speak(700);
    act(() => result.current.stop());
    expect(resolvers).toHaveLength(2);
    await act(async () => { resolvers[1]('two'); });
    expect(onText).not.toHaveBeenCalled();
    await act(async () => { resolvers[0]('one'); });
    await flush();
    expect(onText.mock.calls.map((c) => c[0])).toEqual(['one', 'two']);
    expect(result.current.state).toBe('idle');
  });

  it('settles and releases the mic when the track ends on its own', async () => {
    client.transcribe.mockResolvedValue('hi');
    const { result, onText } = setup();
    await act(async () => { await result.current.start(); });
    await speak();
    await act(async () => { FakeRecorder.instances[0].stop(); }); // mic unplugged
    await flush();
    expect(trackStop).toHaveBeenCalled();
    expect(onText).toHaveBeenCalledWith('hi');
    expect(result.current.state).toBe('idle');
  });

  it('releases the mic and reports when the recorder refuses to start', async () => {
    FakeRecorder.failNext = true;
    const { result, onError } = setup();
    await act(async () => { await result.current.start(); });
    expect(trackStop).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/couldn't start/));
    expect(result.current.state).toBe('idle');
  });

  it("drops text that lands after the account changed", async () => {
    let resolve!: (t: string) => void;
    client.transcribe.mockImplementation(() => new Promise((r) => { resolve = r; }));
    const { result, rerender, onText } = setup('alice');
    await act(async () => { await result.current.start(); });
    await speak();
    act(() => result.current.stop());
    rerender({ username: 'bob' });
    await act(async () => { resolve('secret from alice'); });
    await flush();
    expect(onText).not.toHaveBeenCalled();
  });
});
