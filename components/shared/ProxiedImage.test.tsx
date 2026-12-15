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
