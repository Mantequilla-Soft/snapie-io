import 'server-only';
import { LEADERBOARD_TOP_N, POINTS_FEATURE_FLAG } from '@/lib/points/config';
import { getLeaderboard, type LeaderboardEntry } from '@/lib/points/awardService';
import { withTimeout } from '@/lib/utils/withTimeout';

export type { LeaderboardEntry };
const LOOKUP_TIMEOUT_MS = 8000;

/** Public top of the board for the first HTML paint. Empty on timeout or
 *  when points are dark — the client still has its own fetch as backup. */
export async function loadLeaderboardInitial(): Promise<LeaderboardEntry[]> {
  if (!POINTS_FEATURE_FLAG) return [];
  try {
    const page = await withTimeout(getLeaderboard(LEADERBOARD_TOP_N, 0), LOOKUP_TIMEOUT_MS);
    return page.entries;
  } catch {
    return [];
  }
}
