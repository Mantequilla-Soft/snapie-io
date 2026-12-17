// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import ScheduledPostsList from './ScheduledPostsList';
import type { ScheduledPostView } from '@/lib/scheduledPosts/client';

const mocks = vi.hoisted(() => ({
  listScheduledSnaps: vi.fn(),
  cancelScheduledSnap: vi.fn(),
}));

vi.mock('@/lib/scheduledPosts/client', () => mocks);

const item = (over: Partial<ScheduledPostView>): ScheduledPostView => ({
  id: 'a', kind: 'snap', permlink: 'p1', title: '', body: 'hello later',
  publishAt: '2026-12-20T15:00:00.000Z', status: 'pending', ...over,
});

const renderList = (variant?: 'full' | 'compact') =>
  render(<ChakraProvider><ScheduledPostsList username="alice" variant={variant} /></ChakraProvider>);

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('ScheduledPostsList', () => {
  it('lists upcoming items and cancels one', async () => {
    mocks.listScheduledSnaps.mockResolvedValue([
      item({ id: 'a', body: 'hello later' }),
      item({ id: 'b', kind: 'post', title: 'My long post', status: 'published', permlink: 'my-long-post' }),
    ]);
    mocks.cancelScheduledSnap.mockResolvedValue('cancelled');
    renderList();

    expect(await screen.findByText('hello later')).toBeTruthy();
    expect(screen.getByText('Only you can see this.')).toBeTruthy();
    expect(screen.getByText('Upcoming')).toBeTruthy();
    expect(screen.getByText('My long post')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe('/@alice/my-long-post');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('hello later')).toBeNull());
    expect(mocks.cancelScheduledSnap).toHaveBeenCalledWith('alice', 'a');
  });

  it('reloads when an item could not be cancelled because it is already publishing', async () => {
    mocks.listScheduledSnaps
      .mockResolvedValueOnce([item({ id: 'a' })])
      .mockResolvedValueOnce([item({ id: 'a', status: 'publishing' })]);
    mocks.cancelScheduledSnap.mockResolvedValue('conflict');
    renderList();

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/Publishing…/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('shows an error and keeps the item when cancelling fails for another reason', async () => {
    mocks.listScheduledSnaps.mockResolvedValue([item({ id: 'a', body: 'hello later' })]);
    mocks.cancelScheduledSnap.mockResolvedValue('failed');
    renderList();

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(mocks.cancelScheduledSnap).toHaveBeenCalled());
    expect(screen.getByText('hello later')).toBeTruthy();
    expect(mocks.listScheduledSnaps).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('says when nothing is scheduled', async () => {
    mocks.listScheduledSnaps.mockResolvedValue([]);
    renderList();
    expect(await screen.findByText('Nothing scheduled.')).toBeTruthy();
  });

  it('offers a retry when the list could not be loaded', async () => {
    mocks.listScheduledSnaps.mockResolvedValueOnce(null).mockResolvedValueOnce([item({})]);
    renderList();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('hello later')).toBeTruthy();
  });

  it('shows nothing in the compact variant when empty', async () => {
    mocks.listScheduledSnaps.mockResolvedValue([]);
    const { container } = renderList('compact');
    await waitFor(() => expect(mocks.listScheduledSnaps).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
