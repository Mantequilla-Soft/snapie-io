import ExplorePage from '@/components/explore/ExplorePage';
import { loadExploreInitial } from '@/lib/hive/exploreInitial';

// Match /api/trending-tags cache window.
export const revalidate = 300;

export default async function Page() {
  const initial = await loadExploreInitial();
  return <ExplorePage initial={initial} />;
}
