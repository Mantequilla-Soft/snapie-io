import type { Metadata } from 'next';
import { buildStaticPageMetadata } from '@/lib/utils/buildMetadata';

// page.tsx is a client component, so the route's metadata lives here.
export const metadata: Metadata = buildStaticPageMetadata({
  path: '/leaderboard',
  title: 'Leaderboard',
  description: 'Snapie Points leaders across the community.',
});

export default function LeaderboardLayout({ children }: { children: React.ReactNode }) {
  return children;
}
