'use client';
import { Box, Button, HStack, Spinner, Text, VStack, useToast } from '@chakra-ui/react';
import { useCallback, useEffect, useState } from 'react';
import { cancelScheduledSnap, listScheduledSnaps, type ScheduledPostView } from '@/lib/scheduledPosts/client';

/** One-line preview: a post's title, or a snap's text with images collapsed. */
export function scheduledPreview(p: ScheduledPostView): string {
  if (p.title) return p.title;
  const text = p.body.replace(/!\[[^\]]*\]\([^)]*\)/g, '🖼').replace(/\s+/g, ' ').trim();
  return text.length > 90 ? `${text.slice(0, 90)}…` : text || '(media only)';
}

const STATUS_LABEL: Record<ScheduledPostView['status'], string> = {
  pending: 'Scheduled',
  publishing: 'Publishing…',
  published: 'Published',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

function failureReason(p: ScheduledPostView): string | null {
  if (p.status !== 'failed') return null;
  if (p.lastError === 'scheduler_not_authorized' || p.lastError === 'not_authorized') return 'posting authority was removed';
  return null;
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

interface ScheduledPostsListProps {
  username: string;
  /** Profile page: headings, empty state and a "nothing scheduled" hint.
   *  The schedule window shows a compact list and nothing when empty. */
  variant?: 'full' | 'compact';
}

/** The logged-in user's scheduled snaps and posts: upcoming ones with Cancel,
 *  then the last few that published or failed. Private: the API only ever
 *  returns the caller's own items. */
export default function ScheduledPostsList({ username, variant = 'full' }: ScheduledPostsListProps) {
  const toast = useToast();
  const [posts, setPosts] = useState<ScheduledPostView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    const list = await listScheduledSnaps(username);
    if (list === null) setFailed(true);
    setPosts(list ?? []);
  }, [username]);

  useEffect(() => { void load(); }, [load]);

  async function handleCancel(id: string) {
    setCancelling(id);
    try {
      const result = await cancelScheduledSnap(username, id);
      if (result === 'cancelled') {
        setPosts(prev => prev?.map(p => (p.id === id ? { ...p, status: 'cancelled' } : p)) ?? prev);
        toast({ title: 'Scheduled item cancelled', status: 'success', duration: 3000 });
      } else if (result === 'conflict') {
        toast({ title: 'That one is already publishing and can no longer be cancelled.', status: 'warning', duration: 4000 });
        void load();
      } else {
        toast({ title: 'Could not cancel it. Check your connection and try again.', status: 'error', duration: 4000 });
      }
    } finally {
      setCancelling(null);
    }
  }

  const full = variant === 'full';

  if (posts === null) {
    return full ? <HStack justify="center" py={8}><Spinner size="md" color="primary" /></HStack> : null;
  }
  if (failed && full) {
    return (
      <VStack py={8} spacing={3}>
        <Text color="gray.500">Could not load your scheduled posts.</Text>
        <Button size="sm" variant="outline" onClick={() => { setPosts(null); void load(); }}>Try again</Button>
      </VStack>
    );
  }

  const upcoming = posts.filter(p => p.status === 'pending' || p.status === 'publishing');
  const recent = posts.filter(p => p.status === 'published' || p.status === 'failed');

  if (upcoming.length === 0 && recent.length === 0) {
    if (!full) return null;
    return (
      <VStack py={8} spacing={2} textAlign="center" color="gray.500">
        <Text fontSize="lg">Nothing scheduled.</Text>
        <Text fontSize="sm">
          Use the clock button in the snap composer, or Schedule next to Publish when writing a post.
        </Text>
        <Button size="sm" variant="outline" as="a" href="/compose" mt={2}>Write a post</Button>
      </VStack>
    );
  }

  const row = (p: ScheduledPostView) => (
    <HStack key={p.id} borderWidth="1px" borderColor="border" borderRadius="md" p={full ? 3 : 2} align="start" spacing={3}>
      <Box flex="1" minW={0}>
        <Text fontSize="sm" noOfLines={2}>
          <Text as="span" fontWeight={600}>{p.kind === 'post' ? 'Post' : 'Snap'} · </Text>
          {scheduledPreview(p)}
        </Text>
        <Text fontSize="xs" color={p.status === 'failed' ? 'red.400' : 'overlay.600'}>
          {STATUS_LABEL[p.status]} · {when(p.status === 'published' && p.publishedAt ? p.publishedAt : p.publishAt)}
          {failureReason(p) && ` · ${failureReason(p)}`}
        </Text>
      </Box>
      {p.status === 'pending' && (
        <Button size="xs" variant="ghost" onClick={() => handleCancel(p.id)} isLoading={cancelling === p.id}>
          Cancel
        </Button>
      )}
      {p.status === 'published' && (
        <Button size="xs" variant="ghost" as="a" href={`/@${username}/${p.permlink}`}>View</Button>
      )}
    </HStack>
  );

  if (!full) {
    return (
      <Box>
        <Text fontSize="sm" fontWeight={600} mb={2}>Your scheduled snaps and posts</Text>
        <VStack align="stretch" spacing={2}>{[...upcoming, ...recent].map(row)}</VStack>
      </Box>
    );
  }

  return (
    <VStack align="stretch" spacing={6} px={4} py={2}>
      <Text fontSize="xs" color="overlay.600">Only you can see this.</Text>
      {upcoming.length > 0 && (
        <Box>
          <Text fontWeight={600} mb={2}>Upcoming</Text>
          <VStack align="stretch" spacing={2}>{upcoming.map(row)}</VStack>
        </Box>
      )}
      {recent.length > 0 && (
        <Box>
          <Text fontWeight={600} mb={2}>Recently published or failed</Text>
          <VStack align="stretch" spacing={2}>{recent.map(row)}</VStack>
        </Box>
      )}
    </VStack>
  );
}
