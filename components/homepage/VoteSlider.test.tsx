// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { ChakraProvider } from '@chakra-ui/react';
import VoteControls from './VoteSlider';

vi.mock('@/hooks/useRememberedVoteWeight', () => ({
  useRememberedVoteWeight: () => ({ weight: 100, setWeight: vi.fn(), rememberWeight: vi.fn() }),
}));

vi.mock('@/components/shared/VotersModal', () => ({ default: () => null }));

describe('VoteControls', () => {
  it('gives the vote heart an accessible name', () => {
    render(
      <ChakraProvider>
        <VoteControls
          initialVoted={false}
          initialVoteCount={3}
          onVote={vi.fn(async () => ({ success: true }))}
        />
      </ChakraProvider>,
    );

    expect(screen.getByRole('button', { name: 'Vote' })).toBeTruthy();
  });

  it("shows the viewer's own vote once the vote list arrives after the first render", () => {
    const onVote = vi.fn(async () => ({ success: true }));
    const ui = (voted: boolean): ReactElement => (
      <ChakraProvider>
        <VoteControls initialVoted={voted} initialVoteCount={3} onVote={onVote} />
      </ChakraProvider>
    );
    const { container, rerender } = render(ui(false));
    expect(container.querySelector('.is-voted')).toBeNull();
    rerender(ui(true));
    expect(container.querySelector('.is-voted')).not.toBeNull();
    // Same votes, now known to include the viewer's: the count does not move.
    expect(container.textContent).toContain('3');
    expect(container.textContent).not.toContain('4');
  });
});
