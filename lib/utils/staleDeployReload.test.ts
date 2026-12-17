import { describe, expect, it } from 'vitest';
import { claimStaleDeployReload, isStaleDeployError, STALE_RELOAD_COOLDOWN_MS } from './staleDeployReload';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('isStaleDeployError', () => {
  it.each([
    [{ name: 'ChunkLoadError', message: 'Loading chunk 123 failed.' }],
    [{ name: 'Error', message: 'Loading CSS chunk app-page failed' }],
    [{ name: 'TypeError', message: 'Failed to fetch dynamically imported module: /_next/x.js' }],
    // Chrome / Firefox
    [{ name: 'TypeError', message: '(0 , a.A) is not a function' }],
    // Safari
    [{ name: 'TypeError', message: "(0,a.A) is not a function. (In '(0,a.A)(e)', '(0,a.A)' is undefined)" }],
    [{ name: 'TypeError', message: 'r.default is not a constructor' }],
  ])('treats %o as a stale build', (error) => {
    expect(isStaleDeployError(error)).toBe(true);
  });

  it.each([
    [{ name: 'Error', message: 'Network request failed' }],
    [{ name: 'TypeError', message: "Cannot read properties of undefined (reading 'x')" }],
    [null],
    [undefined],
  ])('leaves %o alone', (error) => {
    expect(isStaleDeployError(error)).toBe(false);
  });
});

describe('claimStaleDeployReload', () => {
  it('allows one reload, then refuses until the cooldown passes', () => {
    const storage = memoryStorage();
    expect(claimStaleDeployReload(storage, 1_000_000)).toBe(true);
    expect(claimStaleDeployReload(storage, 1_000_000 + 5_000)).toBe(false);
    expect(claimStaleDeployReload(storage, 1_000_000 + STALE_RELOAD_COOLDOWN_MS)).toBe(true);
  });

  it('never reloads without storage, so a broken page cannot loop', () => {
    expect(claimStaleDeployReload(null)).toBe(false);
    const throwing = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(claimStaleDeployReload(throwing)).toBe(false);
  });
});
