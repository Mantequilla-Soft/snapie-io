'use client';
import { Box, Skeleton } from '@chakra-ui/react';
import NextImage, { type ImageLoader } from 'next/image';
import { memo, useState } from 'react';
import { useImageRetryOnce } from '@/hooks/useImageRetryOnce';
import { FEED_DISPLAY_WIDTH, resolveDisplayImageSrc } from '@/lib/images/feedImageSrc';
import { feedImageLoad, feedLcpImageUrl } from '@/lib/images/feedLcp';

interface ImageWithFallbackProps {
  url: string;
  alt: string;
  /** Home-feed LCP photo. Preload and fetchpriority=high. Ignored for GIF and video. */
  priority?: boolean;
  /** Probe rejected this URL (oversized, or a photo that is actually a GIF). */
  defer?: boolean;
  /** Other first-viewport images. In the HTML at 640px, no fade, not preloaded. */
  painted?: boolean;
}

const feedLcpLoader: ImageLoader = ({ src, quality }) => feedLcpImageUrl(src, quality);

/**
 * A failed image load (dead link, expired CDN URL, or a browser/ad-blocker
 * silently refusing the request — e.g. Twitter's "amplify_video_thumb"
 * thumbnails commonly get filtered by ad-blocklists since they're part of
 * Twitter's ad product) used to just vanish: onError set display:none with
 * no fallback UI at all, so there was no way to tell a broken image from a
 * post that never had one. It now keeps a neutral tile in the same box.
 * Shared by MediaRenderer (single image) and ImageCarousel (multiple
 * images) so both fail the same way.
 *
 * Fixed aspect-ratio box (design decision, not a real dimension): the old
 * width=100%/maxH=480px/height=auto layout left the box's height unknown
 * until the image itself finished loading, then resolved to whatever the
 * image's natural ratio dictated. Harmless for a page that mounts once, but
 * SnapList's Virtuoso virtualization (see SnapList.tsx) remounts a card
 * every time it re-enters the scroll window — so that same load-then-jump
 * was repeating on every scroll-back, forcing Virtuoso to re-measure the
 * item and shift everything below it mid-gesture. Locking the box to a
 * constant aspect-ratio up front means its height is known before the image
 * ever starts loading, so there is nothing left to jump. objectFit="cover"
 * crops to fill it instead of letter-boxing.
 *
 * Hive photos load from `images.hive.blog` at 640px. Other photos load from
 * `/img/640/…`, which is resized once and cacheable at the edge. Photos stay
 * `loading="eager"`: the feed
 * mounts cards ahead of the viewport, further out than the browser's own
 * lazy-load threshold, so lazy was delaying the fetch until the user was
 * nearly on top of the image. Eager lets a photo start the moment the card
 * mounts. next/image also covers the cached-image case (a remount where
 * `complete` is already true) that used to need a manual ref check.
 *
 * GIF and video are the exception. next/image does not usefully shrink a
 * GIF, and a multi-megabyte file in the first card becomes LCP if it is
 * eager. Those URLs load lazy at low priority, and `priority` cannot
 * override that. An oversized photo the home feed probed is passed `defer`.
 *
 * A first-viewport photo has to paint from the server HTML. Opacity 0
 * until onLoad stays invisible until hydration, and a shimmer of the same
 * box can become the LCP element instead of the photo. Below-fold images
 * keep the fade. Only the chosen photo is preloaded, at a fixed 640px.
 */
export const IMAGE_ASPECT_RATIO = 4 / 3;
const FEED_IMAGE_SIZES = '(max-width: 600px) 100vw, 540px';
/** Slot the card actually paints. Attributes, not `fill`, so the HTML has
 *  width and height (Lighthouse unsized-images). CSS still stretches the
 *  image over the 4/3 box. */
const FEED_IMAGE_WIDTH = 540;
const FEED_IMAGE_HEIGHT = Math.round(FEED_IMAGE_WIDTH / IMAGE_ASPECT_RATIO);

/** Neutral tile in the same 4/3 box. No `<img>`, so a dead file does not
 *  flash the browser's broken-image icon or change the card height. */
function ImageFallback() {
  return (
    <Box
      aspectRatio={IMAGE_ASPECT_RATIO}
      width="100%"
      bg="whiteAlpha.200"
      role="img"
      aria-label="Image unavailable"
      data-image-fallback=""
    />
  );
}

const ImageWithFallback = memo(function ImageWithFallback({
  url,
  alt,
  priority = false,
  defer = false,
  painted = false,
}: ImageWithFallbackProps) {
  // One retry before the tile: a 429 or a dropped request is usually gone a moment later.
  const [isLoaded, setIsLoaded] = useState(false);
  const resolved = resolveDisplayImageSrc(url, FEED_DISPLAY_WIDTH);
  const retry = useImageRetryOnce(resolved?.src);

  if (retry.failed || !resolved) {
    return <ImageFallback />;
  }
  if (retry.waiting) {
    // Same 4/3 box, so the card height does not move while the retry waits.
    return (
      <Box position="relative" aspectRatio={IMAGE_ASPECT_RATIO} width="100%">
        <Skeleton position="absolute" inset={0} speed={0.9} />
      </Box>
    );
  }

  const load = feedImageLoad(url, { priority, defer });
  // GIF, video, and oversized media stay lazy even in the first viewport.
  const deferred = load.loading === 'lazy';
  const immediate = !deferred && (priority || painted || load.priority);
  const hiddenUntilLoad = !immediate;

  return (
    <Box position="relative" aspectRatio={IMAGE_ASPECT_RATIO} width="100%">
      {hiddenUntilLoad && !isLoaded && <Skeleton position="absolute" inset={0} speed={0.9} />}
      <NextImage
        key={retry.attempt}
        src={resolved.src}
        alt={alt}
        width={FEED_IMAGE_WIDTH}
        height={FEED_IMAGE_HEIGHT}
        sizes={FEED_IMAGE_SIZES}
        loader={resolved.unoptimized ? undefined : feedLcpLoader}
        priority={load.priority}
        loading={load.loading}
        fetchPriority={load.fetchPriority}
        decoding={load.priority ? 'sync' : 'async'}
        unoptimized={resolved.unoptimized}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          ...(hiddenUntilLoad
            ? { opacity: isLoaded ? 1 : 0, transition: 'opacity 0.15s ease-out' }
            : null),
        }}
        onLoad={() => setIsLoaded(true)}
        onError={retry.onError}
      />
    </Box>
  );
});

export default ImageWithFallback;
