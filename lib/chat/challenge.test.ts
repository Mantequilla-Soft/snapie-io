import { describe, it, expect } from 'vitest';
import { challengeFor, isChallengeFor } from './challenge';

describe('chat challenges', () => {
  it('names the account they were issued for', () => {
    const c = challengeFor('alice', '2f1c');
    expect(c).toBe('snapie-chat:alice:2f1c');
    expect(isChallengeFor(c, 'alice')).toBe(true);
  });

  it.each([
    ['another account', 'snapie-chat:bob:2f1c'],
    ['an account whose name starts the same', 'snapie-chat:alice2:2f1c'],
    ['the old bare-uuid format', '2f1c-uuid'],
    ['an empty id', 'snapie-chat:alice:'],
  ])('rejects %s', (_label, challenge) => {
    expect(isChallengeFor(challenge, 'alice')).toBe(false);
  });
});
