// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GamesPage from './page';

const mocks = vi.hoisted(() => ({
  isLoggedIn: false,
  username: null as string | null,
  points: null as { balance: number } | null,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ isLoggedIn: mocks.isLoggedIn, username: mocks.username }),
}));
vi.mock('@/hooks/usePointsSummary', () => ({ usePointsSummary: () => mocks.points }));
vi.mock('@/contexts/LoginModalContext', () => ({ useLoginModal: () => ({ openLoginModal: vi.fn() }) }));
vi.mock('@/lib/points/config', () => ({ GAMES_FEATURE_FLAG: true }));
const hiveXi = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/games/hiveXi', () => ({ get HIVE_XI_FEATURE_FLAG() { return hiveXi.on; } }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: () => false,
    }),
  });
}

const renderPage = () => render(<ChakraProvider><GamesPage /></ChakraProvider>);

beforeEach(() => {
  mocks.isLoggedIn = false;
  mocks.username = null;
  mocks.points = null;
});
afterEach(cleanup);

describe('/games hub points balance', () => {
  it('shows the Snapie Points balance to a signed-in user', () => {
    mocks.isLoggedIn = true;
    mocks.username = 'alice';
    mocks.points = { balance: 42 };
    renderPage();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText(/Snapie Points$/)).toBeTruthy();
  });

  it('shows a dash while the balance loads', () => {
    mocks.isLoggedIn = true;
    mocks.username = 'alice';
    renderPage();
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('shows no balance to a guest', () => {
    renderPage();
    expect(screen.queryByText(/Balance:/)).toBeNull();
  });

  it('does not put a button inside the Blocks link', () => {
    renderPage();
    const blocks = screen.getByRole('link', { name: /Snapie Blocks/i });
    expect(blocks.querySelector('button')).toBeNull();
    expect(blocks.textContent).toContain('Play');
  });

  it('does not wrap a guest card in a button', () => {
    renderPage();
    const quest = screen.getByRole('button', { name: /Snapie Quest/i });
    expect(quest.tagName).toBe('DIV');
    expect(quest.querySelector('button')).toBeNull();
  });

  it('opens Hive XI for a guest', () => {
    renderPage();
    expect(screen.getByRole('link', { name: /Hive XI/i }).getAttribute('href')).toBe('/games/hive-xi');
  });

  it('hides Hive XI when its flag is off', async () => {
    hiveXi.on = false;
    vi.resetModules();
    const { default: Page } = await import('./page');
    render(<ChakraProvider><Page /></ChakraProvider>);
    expect(screen.getByText('Snapie Blocks')).toBeTruthy();
    expect(screen.queryByText('Hive XI')).toBeNull();
    hiveXi.on = true;
  });
});
