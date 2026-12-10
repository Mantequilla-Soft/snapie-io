import { notFound } from 'next/navigation';
import ProfilePage from '@/components/profile/ProfilePage';
import { accountExists, loadProfileSeed } from '@/lib/hive/profileSeed';
import { loadProfilePostSeed } from '@/lib/hive/profilePostSeed';
import { loadProfileSnapSeed } from '@/lib/hive/profileSnapSeed';
import { isCommunityRoleMuted } from '@/lib/hive/muted-accounts';
import { withTimeout } from '@/lib/utils/withTimeout';

/** Same budget as the snap and post seeds, so the mute check never makes
 *  the profile wait longer than they do. */
const MUTE_CHECK_TIMEOUT_MS = 2500;

export default async function ProfileView({ username }: { username: string }) {
  const [seed, snapSeed, postSeed, muted] = await Promise.all([
    loadProfileSeed(username),
    loadProfileSnapSeed(username),
    loadProfilePostSeed(username),
    withTimeout(isCommunityRoleMuted(username), MUTE_CHECK_TIMEOUT_MS).catch(() => 'unknown' as const),
  ]);
  // Community-role mutes apply to every visitor, crawlers included (same
  // rule as PostView). A muted or unconfirmed author's snaps and posts stay
  // out of the HTML; the client mute gate decides what the browser shows.
  const seedContent = muted === false;
  const initialSnaps = seedContent ? snapSeed : [];
  const initialPosts = seedContent ? postSeed : [];

  if (!seed) {
    // Seed null means timeout or missing. Only hard-404 when the account
    // truly does not exist — a slow node should not 404 a real profile.
    if ((await accountExists(username)) === false) notFound();
  }

  return (
    <ProfilePage
      username={username}
      initialAccount={seed?.account ?? null}
      initialProfile={seed?.profile ?? null}
      initialSnaps={initialSnaps}
      initialPosts={initialPosts}
    />
  );
}
