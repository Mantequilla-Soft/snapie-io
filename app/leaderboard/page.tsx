import LeaderboardPage from '@/components/leaderboard/LeaderboardPage';
import { loadLeaderboardInitial } from '@/lib/points/leaderboardInitial';

// Public board; short cache so ranks stay fresh without blocking every visit.
export const revalidate = 60;

export default async function Page() {
  const initialEntries = await loadLeaderboardInitial();
  return <LeaderboardPage initialEntries={initialEntries} />;
}
