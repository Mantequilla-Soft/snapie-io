'use client';

import dynamic from 'next/dynamic';

// Swiper and the 3Speak player need the browser. The server page already
// painted the Shorts LCP text underneath this shell.
const ShortsPlayer = dynamic(() => import('@/components/shorts/ShortsPlayer'), {
  ssr: false,
  loading: () => null,
});

export default function ShortsPageClient() {
  return <ShortsPlayer />;
}
