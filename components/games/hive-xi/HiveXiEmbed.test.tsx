// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HiveXiEmbed } from './HiveXiEmbed';

const ORIGIN = 'https://hivexi.hivecuba.org';
const NONCE = 'nonce-from-hive-xi-backend';
const mocks = vi.hoisted(() => ({
  username: null as string | null,
  openLoginModal: vi.fn(),
  ensureSessionToken: vi.fn(),
  storedSessionToken: vi.fn(),
  fetchWithStoredSession: vi.fn(),
}));
vi.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ username: mocks.username }) }));
vi.mock('@/contexts/LoginModalContext', () => ({ useLoginModal: () => ({ openLoginModal: mocks.openLoginModal }) }));
vi.mock('@/lib/points/client', () => ({
  ensureSessionToken: mocks.ensureSessionToken,
  storedSessionToken: mocks.storedSessionToken,
  fetchWithStoredSession: mocks.fetchWithStoredSession,
}));

const tree = () => <ChakraProvider><HiveXiEmbed /></ChakraProvider>;
const ok = (token: string) => ({ ok: true, status: 200, json: async () => ({ token }) });

function open() {
  const view = render(tree());
  const win = (screen.getByTitle('Hive XI') as HTMLIFrameElement).contentWindow!;
  const sent = vi.spyOn(win, 'postMessage').mockImplementation(() => {});
  const receive = (over: Partial<MessageEventInit> = {}) =>
    act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', { origin: ORIGIN, source: win, data: { type: 'hivexi:ready', nonce: NONCE }, ...over }),
      );
    });
  const login = (name: string | null) =>
    act(async () => {
      mocks.username = name;
      view.rerender(tree());
    });
  return { sent, receive, login };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.username = null;
  mocks.fetchWithStoredSession.mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('HiveXiEmbed', () => {
  it('answers a guest with a null identity and no request', async () => {
    const { sent, receive } = open();
    await receive();
    expect(sent).toHaveBeenCalledWith({ type: 'hivexi:identity', token: null }, ORIGIN);
    expect(mocks.fetchWithStoredSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(mocks.openLoginModal).toHaveBeenCalled();
  });

  it('sends the ticket to the exact origin without a wallet prompt', async () => {
    mocks.username = 'alice';
    mocks.fetchWithStoredSession.mockResolvedValue(ok('ticket'));
    const { sent, receive } = open();
    await receive();
    expect(sent.mock.calls).toEqual([[{ type: 'hivexi:identity', token: 'ticket' }, ORIGIN]]);
    expect(JSON.parse(mocks.fetchWithStoredSession.mock.calls[0][2].body)).toEqual({ nonce: NONCE });
    expect(mocks.ensureSessionToken).not.toHaveBeenCalled();
    expect(screen.getByText('Connected as @alice')).toBeTruthy();
  });

  it('ignores other origins, other windows and malformed messages', async () => {
    mocks.username = 'alice';
    const { sent, receive } = open();
    await receive({ origin: 'https://evil.example' });
    await receive({ source: window });
    await receive({ data: { type: 'hivexi:ready', nonce: 'x' } });
    await receive({ data: null });
    expect(sent).not.toHaveBeenCalled();
    expect(mocks.fetchWithStoredSession).not.toHaveBeenCalled();
  });

  it('Connect signs first, then asks the iframe for a fresh nonce', async () => {
    mocks.username = 'alice';
    const { sent, receive } = open();
    await receive();
    sent.mockClear();
    mocks.ensureSessionToken.mockImplementation(async () => {
      expect(sent).not.toHaveBeenCalled();
      return 'session';
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
    expect(sent.mock.calls).toEqual([[{ type: 'hivexi:connect' }, ORIGIN]]);
    mocks.fetchWithStoredSession.mockResolvedValue(ok('ticket'));
    await receive({ data: { type: 'hivexi:ready', nonce: 'a-second-fresh-nonce' } });
    expect(sent).toHaveBeenLastCalledWith({ type: 'hivexi:identity', token: 'ticket' }, ORIGIN);
  });

  it('stays a guest when the signature is declined', async () => {
    mocks.username = 'alice';
    mocks.ensureSessionToken.mockResolvedValue(null);
    const { sent, receive } = open();
    await receive();
    sent.mockClear();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
    expect(sent).not.toHaveBeenCalled();
    expect(screen.getByText(/Playing as a guest/)).toBeTruthy();
  });

  it('logs the iframe out, and re-identifies on an account switch', async () => {
    mocks.username = 'alice';
    mocks.storedSessionToken.mockReturnValue('session');
    mocks.fetchWithStoredSession.mockResolvedValue(ok('ticket'));
    const { sent, receive, login } = open();
    await receive();
    sent.mockClear();
    await login('bob');
    expect(sent.mock.calls.map(([m]) => m)).toEqual([{ type: 'hivexi:logout' }, { type: 'hivexi:connect' }]);
    await receive();
    expect(mocks.fetchWithStoredSession.mock.lastCall![0]).toBe('bob');
    sent.mockClear();
    await login(null);
    expect(sent.mock.calls.map(([m]) => m)).toEqual([{ type: 'hivexi:logout' }]);
  });

  it('drops a ticket that arrives after the user logged out', async () => {
    mocks.username = 'alice';
    let finish!: (v: unknown) => void;
    mocks.fetchWithStoredSession.mockReturnValue(new Promise((r) => { finish = r; }));
    const { sent, receive, login } = open();
    await receive();
    await login(null);
    await act(async () => finish(ok('alice-ticket')));
    expect(sent.mock.calls.map(([m]) => m)).toEqual([{ type: 'hivexi:logout' }]);
  });

  it('shows an error when the server fails or the iframe never answers', async () => {
    mocks.username = 'alice';
    mocks.fetchWithStoredSession.mockResolvedValue({ ok: false, status: 503 });
    const { receive } = open();
    await receive();
    expect(screen.getByText(/Could not connect/)).toBeTruthy();

    vi.useFakeTimers();
    mocks.ensureSessionToken.mockResolvedValue('session');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
    expect(screen.queryByText(/Could not connect/)).toBeNull();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.getByText(/Could not connect/)).toBeTruthy();
  });
});
