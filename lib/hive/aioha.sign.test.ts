// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSignDeclined, isWalletCoolingDown } from './walletSign';

const loadRealAioha = vi.fn();

vi.mock('@/lib/aioha/load-real', () => ({
  loadRealAioha: () => loadRealAioha(),
}));

vi.mock('./hiveclient', () => ({
  fetchHealthyNodes: vi.fn(async () => []),
}));

type AiohaSignResult = {
  success: boolean;
  result?: string;
  error?: unknown;
  message?: unknown;
  errorCode?: number;
};

function fakeAioha() {
  return {
    registerKeychain: vi.fn(),
    registerLedger: vi.fn(),
    registerPeakVault: vi.fn(),
    registerHiveAuth: vi.fn(),
    registerHiveSigner: vi.fn(),
    setApi: vi.fn(),
    loadAuth: vi.fn(),
    getCurrentUser: () => 'alice',
    getCurrentProvider: () => 'keychain',
    isLoggedIn: () => true,
    signMessage: vi.fn(async (): Promise<AiohaSignResult> => ({ success: true, result: 'sig' })),
    on: vi.fn(),
    off: vi.fn(),
  };
}

beforeEach(() => {
  vi.resetModules();
  loadRealAioha.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  delete (window as unknown as { hive_keychain?: unknown }).hive_keychain;
  delete (globalThis as { __snapieWalletSignHub?: unknown }).__snapieWalletSignHub;
  delete (globalThis as { __snapieApprovalOverlay?: unknown }).__snapieApprovalOverlay;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('signMessageWithAioha without Keychain', () => {
  it('does not throw requestSignBuffer when the extension is missing', async () => {
    const instance = fakeAioha();
    loadRealAioha.mockResolvedValue({ Aioha: function Aioha() { return instance; } });
    const { signMessageWithAioha, KeyTypes } = await import('./aioha');

    await expect(
      signMessageWithAioha('challenge', KeyTypes.Posting, 'Enable Snapie Points', { silent: true }),
    ).rejects.toMatchObject({ code: 'wallet_not_injected' });
    expect(instance.signMessage).not.toHaveBeenCalled();
  }, 10000);

  it('signs once Keychain has injected', async () => {
    const instance = fakeAioha();
    loadRealAioha.mockResolvedValue({ Aioha: function Aioha() { return instance; } });
    (window as unknown as { hive_keychain?: { requestSignBuffer: () => void } }).hive_keychain = {
      requestSignBuffer: () => {},
    };
    const { signMessageWithAioha, KeyTypes } = await import('./aioha');
    const signed = await signMessageWithAioha('challenge', KeyTypes.Posting, 'Enable Snapie Points');
    expect(signed.result).toBe('sig');
    expect(instance.signMessage).toHaveBeenCalledTimes(1);
  });

  it('joins a second sign onto the in-flight prompt', async () => {
    const instance = fakeAioha();
    let release: (value: { success: boolean; result: string }) => void = () => {};
    instance.signMessage.mockImplementation(() => new Promise((resolve) => {
      release = resolve;
    }));
    loadRealAioha.mockResolvedValue({ Aioha: function Aioha() { return instance; } });
    (window as unknown as { hive_keychain?: { requestSignBuffer: () => void } }).hive_keychain = {
      requestSignBuffer: () => {},
    };
    const { signMessageWithAioha, KeyTypes } = await import('./aioha');
    const first = signMessageWithAioha('challenge', KeyTypes.Posting);
    const second = signMessageWithAioha('challenge', KeyTypes.Posting);
    await vi.waitFor(() => expect(instance.signMessage).toHaveBeenCalledTimes(1));
    release({ success: true, result: 'sig' });
    await expect(first).resolves.toMatchObject({ result: 'sig' });
    await expect(second).resolves.toMatchObject({ result: 'sig' });
    expect(instance.signMessage).toHaveBeenCalledTimes(1);
  });

  async function signWith(result: AiohaSignResult, silent?: boolean) {
    const instance = fakeAioha();
    instance.signMessage.mockResolvedValue(result);
    loadRealAioha.mockResolvedValue({ Aioha: function Aioha() { return instance; } });
    (window as unknown as { hive_keychain?: { requestSignBuffer: () => void } }).hive_keychain = {
      requestSignBuffer: () => {},
    };
    const { signMessageWithAioha, KeyTypes } = await import('./aioha');
    const pending = signMessageWithAioha('challenge', KeyTypes.Posting, 'Enable Snapie Points', silent ? { silent: true } : {});
    return { instance, pending };
  }

  it('remembers an unlabeled Keychain cancel so the next page does not prompt', async () => {
    const { instance, pending } = await signWith({ success: false, errorCode: 5000 });
    await expect(pending).rejects.toMatchObject({ code: 'user_cancel' });
    expect(isSignDeclined()).toBe(true);

    instance.signMessage.mockClear();
    const { signMessageWithAioha, KeyTypes } = await import('./aioha');
    await expect(
      signMessageWithAioha('challenge', KeyTypes.Posting, 'Enable Snapie Points', { silent: true }),
    ).rejects.toMatchObject({ code: 'user_cancel' });
    expect(instance.signMessage).not.toHaveBeenCalled();
  });

  it('treats a nested reject message as a decline', async () => {
    const { pending } = await signWith({
      success: false,
      errorCode: 5000,
      error: { message: 'The user rejected the request' },
    });
    await expect(pending).rejects.toMatchObject({ code: 'user_cancel' });
    expect(isSignDeclined()).toBe(true);
  });

  it('still surfaces a real sign error when the user asked to sign', async () => {
    const { pending } = await signWith({ success: false, error: 'Node error', errorCode: 5000 });
    await expect(pending).rejects.toThrow('Node error');
    expect(isSignDeclined()).toBe(false);
  });

  it('cools down briefly after a silent sign fails for another reason, without a 30-minute decline', async () => {
    const { instance, pending } = await signWith({ success: false, error: 'Node error', errorCode: 5000 }, true);
    await expect(pending).rejects.toThrow('Node error');
    expect(isSignDeclined()).toBe(false);
    expect(isWalletCoolingDown()).toBe(true);
    instance.signMessage.mockClear();
    const { signMessageWithAioha, KeyTypes } = await import('./aioha');
    await expect(
      signMessageWithAioha('challenge', KeyTypes.Posting, 'Enable Snapie Points', { silent: true }),
    ).rejects.toMatchObject({ code: 'wallet_not_injected' });
    expect(instance.signMessage).not.toHaveBeenCalled();
  });

  it('does not treat a thrown network error during a silent sign as a cancel', async () => {
    const instance = fakeAioha();
    instance.signMessage.mockRejectedValue(new Error('network down'));
    loadRealAioha.mockResolvedValue({ Aioha: function Aioha() { return instance; } });
    (window as unknown as { hive_keychain?: { requestSignBuffer: () => void } }).hive_keychain = {
      requestSignBuffer: () => {},
    };
    const { signMessageWithAioha, KeyTypes } = await import('./aioha');
    await expect(
      signMessageWithAioha('challenge', KeyTypes.Posting, 'Enable Snapie Points', { silent: true }),
    ).rejects.toThrow('network down');
    expect(isSignDeclined()).toBe(false);
    expect(isWalletCoolingDown()).toBe(true);
  });
});

describe('requests waiting behind a pending vote', () => {
  async function pendingVote(user: () => string = () => 'alice') {
    let answerVote: (value: unknown) => void = () => {};
    const instance = {
      ...fakeAioha(),
      getCurrentUser: user,
      vote: vi.fn(() => new Promise((resolve) => { answerVote = resolve; })),
    };
    loadRealAioha.mockResolvedValue({ Aioha: function Aioha() { return instance; } });
    (window as unknown as { hive_keychain?: object }).hive_keychain = { requestSignBuffer: () => {} };
    const aioha = await import('./aioha');
    const first = aioha.voteWithAioha('bob', 'one');
    await vi.waitFor(() => expect(instance.vote).toHaveBeenCalledTimes(1));
    return { aioha, instance, first, answerVote: () => answerVote({ success: true, result: 'tx' }) };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('never sends a signature that was dismissed while it waited', async () => {
    const { aioha, instance, first, answerVote } = await pendingVote();
    const signing = aioha.signMessageWithAioha('challenge');
    const rejected = expect(signing).rejects.toMatchObject({ code: 'user_cancel' });
    await tick();
    aioha.dismissHiveApproval();
    await rejected;
    answerVote();
    await first;
    await tick();
    expect(instance.signMessage).not.toHaveBeenCalled();
  });

  it('refuses a queued vote after an account switch, and frees the queue', async () => {
    let user = 'alice';
    const { aioha, instance, first, answerVote } = await pendingVote(() => user);
    const second = aioha.voteWithAioha('bob', 'two');
    const rejected = expect(second).rejects.toThrow(/account changed/i);
    await tick();
    user = 'carol';
    answerVote();
    await first;
    await rejected;
    expect(instance.vote).toHaveBeenCalledTimes(1);
    const third = aioha.voteWithAioha('bob', 'three');
    await vi.waitFor(() => expect(instance.vote).toHaveBeenCalledTimes(2));
    answerVote();
    await third;
  });
});
