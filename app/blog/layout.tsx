import type { Metadata } from 'next';
import { buildStaticPageMetadata } from '@/lib/utils/buildMetadata';

// Route metadata lives here so the page component can stay a server fetch.
export const metadata: Metadata = buildStaticPageMetadata({
  path: '/blog',
  title: 'Blogs',
  description: 'Long-form posts from the Hive community, curated on Snapie.',
});

export default function BlogLayout({ children }: { children: React.ReactNode }) {
  return children;
}
