import type { Metadata } from 'next';
import { buildStaticPageMetadata } from '@/lib/utils/buildMetadata';

// page.tsx is a client component, so the route's metadata lives here.
export const metadata: Metadata = buildStaticPageMetadata({
  path: '/privacy',
  title: 'Privacy policy',
  description: 'What Snapie collects, where it goes, and what stays public on the Hive blockchain.',
});

export default function PrivacyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
