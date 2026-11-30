import type { Metadata } from 'next';
import { buildStaticPageMetadata } from '@/lib/utils/buildMetadata';

// page.tsx is a client component, so the route's metadata lives here.
export const metadata: Metadata = buildStaticPageMetadata({
  path: '/hangouts',
  title: 'OpenPods',
  description: 'Live audio rooms and upcoming OpenPods on Snapie.',
});

export default function HangoutsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
