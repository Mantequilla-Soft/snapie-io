// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { createElement } from 'react';
import { cachedDisplayImagePath, FEED_DISPLAY_WIDTH } from '@/lib/images/feedImageSrc';
import { IMAGE_RETRY_DELAY_MS, IMAGE_RETRY_JITTER_MS } from '@/hooks/useImageRetryOnce';
import ImageWithFallback from './ImageWithFallback';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// Regression test: a failed image (dead link, expired CDN URL, or a
// browser/ad-blocker silently refusing the request) used to just vanish —
// onError set display:none with zero fallback UI, so a broken image and a
// post that never had one looked identical. Confirmed live with a real
// ad-blocked Twitter thumbnail URL before this fix existed.

function decodedSrc(img: Element | null): string {
  // next/image percent-encodes the proxy src, and the proxy percent-encodes
  // the upstream URL, so the attribute needs two passes to show the original.
  let src = img?.getAttribute('src') ?? '';
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(src);
      if (next === src) break;
      src = next;
    } catch {
      break;
    }
  }
  return src;
}

describe('ImageWithFallback', () => {
  it('renders the image normally before any error', () => {
    const { container } = render(createElement(ImageWithFallback, { url: 'https://example.com/pic.jpg', alt: 'a photo' }));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    // Other hosts are a same-origin /img file, not a 1920px optimizer URL.
    const src = decodedSrc(img);
    expect(src).toContain(cachedDisplayImagePath('https://example.com/pic.jpg', FEED_DISPLAY_WIDTH));
    expect(src).not.toContain('/_next/image');
    expect(img?.getAttribute('alt')).toBe('a photo');
    expect(img?.getAttribute('loading')).toBe('eager');
    expect(img?.getAttribute('fetchpriority')).not.toBe('low');
    expect(screen.queryByText('Image failed to load.')).toBeNull();
  });

  it('does not eager-load a GIF, even when asked to prioritize it', () => {
    const { container } = render(createElement(ImageWithFallback, {
      url: 'https://media.giphy.com/media/abc/giphy.gif',
      alt: 'a gif',
      priority: true,
      painted: true,
    }));
    const img = container.querySelector('img');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('fetchpriority')).toBe('low');
    expect(decodedSrc(img)).toContain('giphy.gif');
  });

  it('marks only a chosen photo as the high-priority image', () => {
    const { container } = render(createElement(ImageWithFallback, {
      url: 'https://images.hive.blog/photo.webp',
      alt: 'a photo',
      priority: true,
    }));
    const img = container.querySelector('img');
    expect(img?.getAttribute('loading')).toBe('eager');
    expect(img?.getAttribute('fetchpriority')).toBe('high');
    expect(img?.getAttribute('decoding')).toBe('sync');
    expect(img?.getAttribute('src') ?? '').toContain('https://images.hive.blog/640x0/https://images.hive.blog/photo.webp');
    expect(img?.getAttribute('src') ?? '').not.toContain('/_next/image');
    expect(img?.getAttribute('style') ?? '').not.toContain('opacity: 0');
    expect(container.querySelector('[class*="chakra-skeleton"]')).toBeNull();
  });

  it('defers a photo the size probe rejected', () => {
    const { container } = render(createElement(ImageWithFallback, {
      url: 'https://images.hive.blog/huge.jpg',
      alt: 'a large photo',
      priority: true,
      defer: true,
      painted: true,
    }));
    const img = container.querySelector('img');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('fetchpriority')).toBe('low');
  });

  it('paints the priority image immediately at a fixed 640px optimizer width', () => {
    const { container } = render(createElement(ImageWithFallback, {
      url: 'https://example.com/pic.jpg',
      alt: 'a photo',
      priority: true,
    }));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    const src = img?.getAttribute('src') ?? '';
    expect(src).toContain(cachedDisplayImagePath('https://example.com/pic.jpg', FEED_DISPLAY_WIDTH));
    expect(src).not.toContain('/_next/image');
    expect(img?.getAttribute('fetchpriority')).toBe('high');
    expect(img?.getAttribute('loading')).not.toBe('lazy');
    expect(img?.getAttribute('decoding')).toBe('sync');
    expect(img?.getAttribute('style') ?? '').not.toContain('opacity: 0');
    expect(container.querySelector('[class*="chakra-skeleton"]')).toBeNull();
  });

  it('paints a non-priority first-viewport image at 640px without a fade or preload', () => {
    const { container } = render(createElement(ImageWithFallback, {
      url: 'https://example.com/pic.jpg',
      alt: 'a photo',
      painted: true,
    }));
    const img = container.querySelector('img');
    expect(img?.getAttribute('src') ?? '').toContain('/img/640/');
    expect(img?.getAttribute('src') ?? '').not.toContain('/_next/image');
    expect(img?.getAttribute('fetchpriority')).not.toBe('high');
    expect(img?.getAttribute('style') ?? '').not.toContain('opacity: 0');
    expect(container.querySelector('[class*="chakra-skeleton"]')).toBeNull();
  });

  it('optimizes a same-origin path directly instead of proxying it', () => {
    const { container } = render(createElement(ImageWithFallback, { url: '/logo.png', alt: 'logo' }));
    const src = decodedSrc(container.querySelector('img'));
    expect(src).toContain('/logo.png');
    expect(src).not.toContain('/api/image-proxy');
  });

  it('keeps a neutral tile with no broken image once the load fails', () => {
    vi.useFakeTimers();
    const { container } = render(createElement(ImageWithFallback, { url: 'https://example.com/dead.jpg', alt: 'a photo' }));

    fireEvent.error(container.querySelector('img')!);
    // First failure: wait, then one more try. The tile is not final yet.
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('img', { name: 'Image unavailable' })).toBeNull();
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS + IMAGE_RETRY_JITTER_MS); });
    fireEvent.error(container.querySelector('img')!);

    expect(container.querySelector('img')).toBeNull();
    const tile = screen.getByRole('img', { name: 'Image unavailable' });
    expect(tile.getAttribute('data-image-fallback')).toBe('');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows the same tile when the url can never be an image', () => {
    const { container } = render(createElement(ImageWithFallback, { url: 'javascript:alert(1)', alt: 'a photo' }));
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: 'Image unavailable' })).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('retries a failed load once before showing the tile (a 429 clears a moment later)', () => {
    vi.useFakeTimers();
    const url = 'https://example.com/busy.jpg';
    const { container } = render(createElement(ImageWithFallback, { url, alt: 'a photo' }));
    const first = container.querySelector('img')!;
    const firstSrc = first.getAttribute('src');

    fireEvent.error(first);
    // Waiting: no broken image and no final tile, and the card keeps its box.
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('img', { name: 'Image unavailable' })).toBeNull();
    expect(container.querySelector('[class*="chakra-skeleton"]')).not.toBeNull();

    // Not before the delay.
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS - 1); });
    expect(container.querySelector('img')).toBeNull();

    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_JITTER_MS + 1); });
    const second = container.querySelector('img');
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(second?.getAttribute('src')).toBe(firstSrc);
    expect(screen.queryByRole('img', { name: 'Image unavailable' })).toBeNull();
  });

  it('shows the tile for good when the retry fails too, and does not try a third time', () => {
    vi.useFakeTimers();
    const { container } = render(createElement(ImageWithFallback, { url: 'https://example.com/dead.jpg', alt: 'a photo' }));
    fireEvent.error(container.querySelector('img')!);
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS + IMAGE_RETRY_JITTER_MS); });
    fireEvent.error(container.querySelector('img')!);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: 'Image unavailable' })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('img', { name: 'Image unavailable' })).toBeTruthy();
  });
});
