// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import BlogCardHero from './BlogCardHero';

vi.mock('@/components/shared/ProxiedImage', () => ({
  default: ({ url, alt, priority }: { url: string; alt?: string; priority?: boolean }) => (
    <img alt={alt || 'photo'} src={url} data-priority={priority ? 'high' : 'auto'} />
  ),
}));

vi.mock('next/dynamic', () => ({
  default: () => function MockCarousel() {
    return <div data-testid="carousel" />;
  },
}));

const image = 'https://images.hive.blog/hero.jpg';

beforeEach(() => {
  cleanup();
});

describe('BlogCardHero', () => {
  it('puts the first photo in the document and skips Swiper for a single image', () => {
    render(
      <BlogCardHero
        imageUrls={[image]}
        visibleImages={1}
        postHref="/@alice/one"
        title="One"
        onNavigate={() => {}}
        onSlideChange={() => {}}
        priority
      />,
    );
    const img = screen.getByRole('img');
    expect(img.getAttribute('src')).toBe(image);
    expect(img.getAttribute('data-priority')).toBe('high');
    expect(screen.queryByTestId('carousel')).toBeNull();
  });

  it('keeps the first photo in the document when a second slide will load later', () => {
    render(
      <BlogCardHero
        imageUrls={[image, 'https://images.hive.blog/two.jpg']}
        visibleImages={2}
        postHref="/@alice/two"
        title="Two"
        onNavigate={() => {}}
        onSlideChange={() => {}}
        priority
      />,
    );
    expect(screen.getByRole('img').getAttribute('src')).toBe(image);
    expect(screen.getByTestId('carousel')).toBeTruthy();
  });
});
