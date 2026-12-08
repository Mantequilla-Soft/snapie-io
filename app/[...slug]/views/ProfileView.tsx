import { notFound } from 'next/navigation';
import ProfilePage from '@/components/profile/ProfilePage';
import { accountExists, loadProfileSeed } from '@/lib/hive/profileSeed';
import { loadProfilePostSeed } from '@/lib/hive/profilePostSeed';
import { loadProfileSnapSeed } from '@/lib/hive/profileSnapSeed';

export default async function ProfileView({ username }: { username: string }) {
  const [seed, initialSnaps, initialPosts] = await Promise.all([
    loadProfileSeed(username),
    loadProfileSnapSeed(username),
    loadProfilePostSeed(username),
  ]);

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
