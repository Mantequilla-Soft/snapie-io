'use client';

import { Box } from '@chakra-ui/react';
import NextImage from 'next/image';
import { useImageRetryOnce } from '@/hooks/useImageRetryOnce';
import { FEED_DISPLAY_WIDTH, resolveDisplayImageSrc } from '@/lib/images/feedImageSrc';

interface ProxiedImageProps {
  url: string;
  alt: string;
  /** Display slot passed to the optimizer. */
  sizes?: string;
  /** Pixel width of the file to fetch. One of 320, 640, 960, 1280. */
  displayWidth?: number;
  objectFit?: 'cover' | 'contain';
  onError?: () => void;
  /** Eager load. Use for the image that is the page's LCP element. */
  priority?: boolean;
}

/**
 * Hive photos load from that CDN. Other photos load from `/img/{width}/…`.
 * The parent supplies the box (`position: relative` and a size). A failed
 * load is an empty tile in that box.
 */
export default function ProxiedImage({
  url,
  alt,
  sizes = '540px',
  displayWidth = FEED_DISPLAY_WIDTH,
  objectFit = 'cover',
  onError,
  priority = false,
}: ProxiedImageProps) {
  const resolved = resolveDisplayImageSrc(url, displayWidth);
  // One retry before the empty tile: a 429 or a dropped request is usually gone a moment later.
  const retry = useImageRetryOnce(resolved?.src);

  if (!resolved || retry.failed) {
    return <Box position="absolute" inset={0} bg="whiteAlpha.200" data-image-fallback="" />;
  }
  if (retry.waiting) {
    return <Box position="absolute" inset={0} bg="whiteAlpha.200" />;
  }

  return (
    <NextImage
      key={retry.attempt}
      src={resolved.src}
      alt={alt}
      // The parent is the box. These attributes are the image's own size in
      // the HTML; the style below still covers that box.
      width={640}
      height={360}
      sizes={sizes}
      // `priority` no longer sets fetchpriority on its own in this Next
      // version. The LCP photo needs both, or the browser queues it behind
      // the scripts.
      priority={priority}
      fetchPriority={priority ? 'high' : undefined}
      loading={priority ? 'eager' : undefined}
      unoptimized={resolved.unoptimized}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit }}
      onError={() => {
        // The parent hears about it only once the retry has failed too.
        retry.onError();
        if (retry.attempt > 0) onError?.();
      }}
    />
  );
}
