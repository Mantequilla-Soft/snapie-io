'use client';

import { Box } from '@chakra-ui/react';
import NextImage from 'next/image';
import { useState } from 'react';
import { resolveFeedImageSrc } from '@/lib/images/feedImageSrc';

interface ProxiedImageProps {
  url: string;
  alt: string;
  /** Display slot passed to the optimizer. */
  sizes?: string;
  objectFit?: 'cover' | 'contain';
  onError?: () => void;
  /** Eager load. Use for the image that is the page's LCP element. */
  priority?: boolean;
}

/**
 * Remote (or same-origin) image via `next/image`. Remote URLs are rewritten
 * to `/api/image-proxy` first. The parent supplies the box (`position:
 * relative` and a size). A failed load is an empty tile in that box.
 */
export default function ProxiedImage({
  url,
  alt,
  sizes = '540px',
  objectFit = 'cover',
  onError,
  priority = false,
}: ProxiedImageProps) {
  const resolved = resolveFeedImageSrc(url);
  const [failed, setFailed] = useState(false);

  if (!resolved || failed) {
    return <Box position="absolute" inset={0} bg="whiteAlpha.200" data-image-fallback="" />;
  }

  return (
    <NextImage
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
        setFailed(true);
        onError?.();
      }}
    />
  );
}
