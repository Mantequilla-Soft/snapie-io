'use client';

import { Box } from '@chakra-ui/react';
import { useCallback, useState } from 'react';
import dynamic from 'next/dynamic';
import ProxiedImage from '@/components/shared/ProxiedImage';

const CARD_IMAGE_HEIGHT = '200px';

const PostCardCarousel = dynamic(() => import('./PostCardCarousel'), { ssr: false });

interface BlogCardHeroProps {
  imageUrls: string[];
  visibleImages: number;
  postHref: string;
  title: string;
  onNavigate: (event: React.MouseEvent) => void;
  onSlideChange: (swiper: { activeIndex: number }) => void;
  /** First card on the blog. Its photo is the LCP image. */
  priority?: boolean;
}

/**
 * The first photo is a normal image in the server HTML. Swiper loads only
 * when there is a second slide, and only after that photo is already in
 * the document. A single-image card never loads the carousel chunk.
 */
export default function BlogCardHero({
  imageUrls,
  visibleImages,
  postHref,
  title,
  onNavigate,
  onSlideChange,
  priority = false,
}: BlogCardHeroProps) {
  const [carouselReady, setCarouselReady] = useState(false);
  const multiple = imageUrls.length > 1;
  const markReady = useCallback(() => setCarouselReady(true), []);

  return (
    <Box
      mt={2}
      w="100%"
      h={CARD_IMAGE_HEIGHT}
      maxH={CARD_IMAGE_HEIGHT}
      overflow="hidden"
      borderRadius="10px"
      position="relative"
      sx={{
        '.swiper, .swiper-wrapper': { height: CARD_IMAGE_HEIGHT },
        '.swiper-slide': { height: CARD_IMAGE_HEIGHT, display: 'flex' },
      }}
    >
      {(!multiple || !carouselReady) && (
        <Box
          as="a"
          href={postHref}
          onClick={onNavigate}
          aria-label={title || 'View post'}
          position="relative"
          display="block"
          h="100%"
          w="100%"
          cursor="pointer"
        >
          <ProxiedImage
            url={imageUrls[0]}
            alt={title || ''}
            sizes="(max-width: 800px) 100vw, 640px"
            priority={priority}
          />
        </Box>
      )}
      {multiple && (
        <PostCardCarousel
          imageUrls={imageUrls}
          visibleImages={visibleImages}
          postHref={postHref}
          title={title}
          onNavigate={onNavigate}
          onSlideChange={onSlideChange}
          priorityFirst={priority}
          onReady={markReady}
        />
      )}
    </Box>
  );
}
