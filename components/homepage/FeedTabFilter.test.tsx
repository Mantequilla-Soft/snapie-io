// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import { createElement } from 'react';

vi.mock('@/components/layout/HiveActivityWidget', () => ({ default: () => null }));

import FeedTabFilter from './FeedTabFilter';

afterEach(() => cleanup());

function renderTabs(props: Partial<React.ComponentProps<typeof FeedTabFilter>> = {}) {
  return render(createElement(ChakraProvider, null, createElement(FeedTabFilter, {
    activeFilter: 'all',
    onFilterChange: vi.fn(),
    ...props,
  })));
}

describe('FeedTabFilter tab intent', () => {
  it('reports hover, focus and touch on a tab before any click', () => {
    const onTabIntent = vi.fn();
    const onFilterChange = vi.fn();
    renderTabs({ onTabIntent, onFilterChange });
    const forYou = screen.getByRole('button', { name: 'For You' });

    fireEvent.mouseEnter(forYou);
    fireEvent.focus(forYou);
    fireEvent.touchStart(forYou);

    expect(onTabIntent).toHaveBeenCalledTimes(3);
    expect(onTabIntent).toHaveBeenCalledWith('community');
    expect(onFilterChange).not.toHaveBeenCalled();
  });

  it('does not report a disabled tab', () => {
    const onTabIntent = vi.fn();
    renderTabs({ onTabIntent, isLoggedIn: false });
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Following' }));
    expect(onTabIntent).not.toHaveBeenCalled();
  });

  it('still works with no onTabIntent', () => {
    renderTabs();
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'For You' }));
  });
});
