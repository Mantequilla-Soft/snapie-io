import type { Metadata } from 'next';
import { buildStaticPageMetadata } from '@/lib/utils/buildMetadata';

// page.tsx is a client component, so the route's metadata lives here.
export const metadata: Metadata = buildStaticPageMetadata({
  path: '/explore',
  title: 'Explore',
  description: 'Trending Hive communities and tags on Snapie.',
});

export default function ExploreLayout({ children }: { children: React.ReactNode }) {
  return children;
}
