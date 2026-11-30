// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import DeferredRightSidebar from './DeferredRightSidebar';

let releasePaint: (() => void) | null = null;
vi.mock('@/lib/perf/afterLcpPaint', () => ({
  afterLcpPaint: () => new Promise<void>((resolve) => {
    releasePaint = resolve;
  }),
}));

vi.mock('@/components/layout/RightSideBar', () => ({
  default: () => <aside data-testid="right-sidebar">sidebar</aside>,
}));

function matchMedia(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  cleanup();
  releasePaint = null;
});

describe('DeferredRightSidebar', () => {
  it('reserves 300px from the md breakpoint and nothing below it', () => {
    const css = readFileSync(resolve(__dirname, '../../app/sidebarSlot.css'), 'utf8');
    const slot = css.slice(css.indexOf('.snapie-right-sidebar-slot'));
    expect(slot).toContain('display: none');
    expect(slot).toContain('@media (min-width: 48em)');
    expect(slot).toContain('width: 300px');
  });

  it('reserves the desktop column on the first render, before the sidebar chunk loads', async () => {
    matchMedia(true);
    render(<DeferredRightSidebar engagedAuthors={new Set()} />);
    const slot = screen.getByTestId('right-sidebar-slot');
    expect(slot.className).toBe('snapie-right-sidebar-slot');
    expect(screen.queryByTestId('right-sidebar')).toBeNull();
    expect(screen.getByTestId('right-sidebar-bee').getAttribute('src')).toBe('/snapie-bee/hammer-a.webp');
    releasePaint?.();
    expect(await screen.findByTestId('right-sidebar')).toBeTruthy();
    expect(screen.getByTestId('right-sidebar-slot')).toBeTruthy();
    expect(screen.queryByTestId('right-sidebar-bee')).toBeNull();
  });

  it('keeps the slot out of the phone layout and does not load the sidebar', () => {
    matchMedia(false);
    render(<DeferredRightSidebar engagedAuthors={new Set()} />);
    expect(screen.getByTestId('right-sidebar-slot').className).toBe('snapie-right-sidebar-slot');
    expect(screen.queryByTestId('right-sidebar')).toBeNull();
    releasePaint?.();
    expect(screen.queryByTestId('right-sidebar')).toBeNull();
  });
});
