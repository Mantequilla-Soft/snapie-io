'use client';

import { useEffect } from 'react';
import { Box } from '@chakra-ui/react';
import ProxiedImage from '@/components/shared/ProxiedImage';
import { Swiper, SwiperSlide } from 'swiper/react';
import { Navigation, Pagination } from 'swiper/modules';
import 'swiper/css';
import 'swiper/css/navigation';
import 'swiper/css/pagination';

const CARD_IMAGE_HEIGHT = '200px';

interface PostCardCarouselProps {
  imageUrls: string[];
  visibleImages: number;
  postHref: string;
  title: string;
  onNavigate: (event: React.MouseEvent) => void;
  onSlideChange: (swiper: { activeIndex: number }) => void;
  /** First slide is the blog LCP image and must not wait on lazy loading. */
  priorityFirst?: boolean;
  /** Fired once Swiper has mounted, so the server-rendered photo can step aside. */
  onReady?: () => void;
}

/** Swiper stays in its own chunk. The card already painted slide 0. */
export default function PostCardCarousel({
  imageUrls,
  visibleImages,
  postHref,
  title,
  onNavigate,
  onSlideChange,
  priorityFirst = false,
  onReady,
}: PostCardCarouselProps) {
  useEffect(() => {
    onReady?.();
  }, [onReady]);

  return (
    <Swiper
      style={{ height: CARD_IMAGE_HEIGHT, width: '100%' }}
      spaceBetween={10}
      slidesPerView={1}
      pagination={{ clickable: true }}
      navigation={true}
      modules={[Navigation, Pagination]}
      onSlideChange={onSlideChange}
    >
      {imageUrls.slice(0, visibleImages).map((url, index) => (
        <SwiperSlide key={index}>
          <Box
            as="a"
            href={postHref}
            onClick={onNavigate}
            aria-label={title || 'View post'}
            position="relative"
            h={CARD_IMAGE_HEIGHT}
            w="100%"
            cursor="pointer"
            overflow="hidden"
            borderRadius="10px"
          >
            <ProxiedImage
              url={url}
              alt={title || ''}
              sizes="(max-width: 800px) 100vw, 640px"
              priority={priorityFirst && index === 0}
            />
          </Box>
        </SwiperSlide>
      ))}
    </Swiper>
  );
}
