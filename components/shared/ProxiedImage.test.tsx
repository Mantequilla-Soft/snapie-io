// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { createElement } from 'react';
import { IMAGE_RETRY_DELAY_MS, IMAGE_RETRY_JITTER_MS } from '@/hooks/useImageRetryOnce';
import ProxiedImage from './ProxiedImage';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ProxiedImage', () => {
  it('retries once, and tells the parent only when the retry fails too', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { container } = render(createElement(ProxiedImage, { url: 'https://example.com/p.jpg', alt: 'p', onError }));

    fireEvent.error(container.querySelector('img')!);
    expect(onError).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-image-fallback]')).toBeNull();

    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS + IMAGE_RETRY_JITTER_MS); });
    fireEvent.error(container.querySelector('img')!);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-image-fallback]')).not.toBeNull();
  });

  it('gives a new url its own retry after the old one used its retry', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { container, rerender } = render(createElement(ProxiedImage, { url: 'https://example.com/a.jpg', alt: 'a', onError }));
    fireEvent.error(container.querySelector('img')!);
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS + IMAGE_RETRY_JITTER_MS); });
    expect(container.querySelector('img')).not.toBeNull(); // a's retry loaded

    // Same instance, new image (an equipped mood badge changing).
    rerender(createElement(ProxiedImage, { url: 'https://example.com/b.jpg', alt: 'b', onError }));
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('[data-image-fallback]')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS + IMAGE_RETRY_JITTER_MS); });
    expect(container.querySelector('img')).not.toBeNull(); // b's retry
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('[data-image-fallback]')).not.toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('drops a pending retry when the url changes', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(createElement(ProxiedImage, { url: 'https://example.com/a.jpg', alt: 'a' }));
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull(); // waiting on a's retry

    rerender(createElement(ProxiedImage, { url: 'https://example.com/b.jpg', alt: 'b' }));
    const img = container.querySelector('img');
    expect(img).not.toBeNull(); // b renders at once, not a placeholder
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS + IMAGE_RETRY_JITTER_MS); });
    // a's timer never fired against b: same element, still the first attempt.
    expect(container.querySelector('img')).toBe(img);
  });

  it('keeps the image when the retry loads', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { container } = render(createElement(ProxiedImage, { url: 'https://example.com/p.jpg', alt: 'p', onError }));
    fireEvent.error(container.querySelector('img')!);
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS + IMAGE_RETRY_JITTER_MS); });
    expect(container.querySelector('img')).not.toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });
});
