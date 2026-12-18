import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISMISSED_TURN_MS, beginApproval, endApproval, resetApprovalOverlayForTests, suppressApproval, takeApprovalTurn } from './approvalOverlay';

afterEach(() => {
  resetApprovalOverlayForTests();
});

describe('approval overlay', () => {
  it('shows the first request and hides when it finishes', () => {
    expect(beginApproval()).toBe(true);
    expect(endApproval()).toBe(true);
  });

  it('keeps a dismiss in place while a queued request is still running', () => {
    expect(beginApproval()).toBe(true);
    suppressApproval();
    expect(beginApproval()).toBe(false);
    expect(endApproval()).toBe(false);
    expect(endApproval()).toBe(true);
    expect(beginApproval()).toBe(true);
    endApproval();
  });
});

describe('approval turns', () => {
  const settled = async (p: Promise<unknown>) => {
    let done = false;
    void p.then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 0));
    return done;
  };

  it('holds a second request until the first finishes', async () => {
    const release = await takeApprovalTurn();
    const second = takeApprovalTurn();
    const third = takeApprovalTurn();
    expect(await settled(second)).toBe(false);
    release();
    expect(await settled(second)).toBe(true);
    expect(await settled(third)).toBe(false);
  });

  it('keeps a dismissed turn until the wallet answers', async () => {
    const release = await takeApprovalTurn();
    const second = takeApprovalTurn();
    const third = takeApprovalTurn();
    suppressApproval();
    expect(await settled(second)).toBe(false);
    release();
    expect(await settled(second)).toBe(true);
    expect(await settled(third)).toBe(false);
  });

  it('gives up on a dismissed request the wallet never answers', async () => {
    vi.useFakeTimers();
    try {
      await takeApprovalTurn();
      beginApproval();
      let started = false;
      void takeApprovalTurn().then(() => { started = true; });
      suppressApproval();
      await vi.advanceTimersByTimeAsync(DISMISSED_TURN_MS - 1);
      expect(started).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toBe(true);
      expect(beginApproval()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
