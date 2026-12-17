'use client';
import {
  Modal, ModalOverlay, ModalContent, ModalHeader, ModalBody, ModalFooter, ModalCloseButton,
  Button, FormControl, FormLabel, FormHelperText, Input, VStack, HStack, Text, Spinner, Box, useToast,
} from '@chakra-ui/react';
import { useCallback, useEffect, useState } from 'react';
import {
  cancelScheduledSnap, checkSchedulerGrant, grantSchedulerAuthority, listScheduledSnaps, scheduleSnap,
  type SchedulerGrant, type ScheduledPostView,
} from '@/lib/scheduledPosts/client';
import type { HiveOp } from '@/lib/scheduledPosts/validate';

interface ScheduleModalProps {
  /** What is being scheduled; only changes the wording. */
  kind?: 'snap' | 'post';
  isOpen: boolean;
  onClose: () => void;
  username: string;
  /** Builds the content from the composer's current contents, or returns null
   *  (after telling the user why) when there is nothing to schedule yet. */
  buildOperations: () => Promise<HiveOp[] | null>;
  /** Clears the composer once it is scheduled. */
  onScheduled: () => void;
}

/** `datetime-local` wants local wall-clock time, not UTC. */
function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultPublishTime(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  return toLocalInputValue(d);
}

function preview(p: ScheduledPostView): string {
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

export default function ScheduleModal({ kind = 'snap', isOpen, onClose, username, buildOperations, onScheduled }: ScheduleModalProps) {
  const toast = useToast();
  const noun = kind === 'post' ? 'post' : 'snap';
  const [grant, setGrant] = useState<SchedulerGrant | null>(null);
  const [grantError, setGrantError] = useState<string | null>(null);
  const [granting, setGranting] = useState(false);
  const [publishAt, setPublishAt] = useState(defaultPublishTime);
  const [submitting, setSubmitting] = useState(false);
  const [posts, setPosts] = useState<ScheduledPostView[]>([]);
  const [isSnapieMode, setIsSnapieMode] = useState(false);

  const refreshPosts = useCallback(async () => {
    setPosts(await listScheduledSnaps(username));
  }, [username]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setGrant(null);
    setGrantError(null);
    setPublishAt(defaultPublishTime());
    import('@/lib/hive/signing').then(m => { if (!cancelled) setIsSnapieMode(m.isSnapieMode()); });
    checkSchedulerGrant(username)
      .then(g => {
        if (cancelled) return;
        setGrant(g);
        if (g.granted) void refreshPosts();
      })
      .catch(() => { if (!cancelled) setGrantError('Could not read your account from Hive. Try again in a moment.'); });
    return () => { cancelled = true; };
  }, [isOpen, username, refreshPosts]);

  async function handleGrant() {
    if (!grant) return;
    setGranting(true);
    setGrantError(null);
    try {
      const ok = await grantSchedulerAuthority(username, grant);
      if (ok) {
        setGrant({ ...grant, granted: true });
        void refreshPosts();
        toast({ title: 'Scheduling enabled', status: 'success', duration: 3000 });
      } else {
        setGrantError('The approval went through but Hive has not shown it yet. Close this and try again in a minute.');
      }
    } catch (err) {
      setGrantError(err instanceof Error ? err.message : 'Could not enable scheduling.');
    } finally {
      setGranting(false);
    }
  }

  async function handleSchedule() {
    const when = new Date(publishAt);
    if (Number.isNaN(when.getTime())) return;
    setSubmitting(true);
    try {
      const operations = await buildOperations();
      if (!operations) return;
      await scheduleSnap(username, operations, when);
      toast({
        title: kind === 'post' ? 'Post scheduled' : 'Snap scheduled',
        description: `It will publish ${when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`,
        status: 'success',
        duration: 4000,
      });
      onScheduled();
      onClose();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : `Could not schedule this ${noun}.`, status: 'error', duration: 5000 });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancel(id: string) {
    if (await cancelScheduledSnap(username, id)) {
      setPosts(prev => prev.map(p => (p.id === id ? { ...p, status: 'cancelled' } : p)));
    } else {
      toast({ title: 'That one is already publishing and can no longer be cancelled.', status: 'warning', duration: 4000 });
      void refreshPosts();
    }
  }

  const now = Date.now();
  const minValue = toLocalInputValue(new Date(now + 3 * 60 * 1000));
  const maxValue = toLocalInputValue(new Date(now + 30 * 24 * 60 * 60 * 1000));
  const visiblePosts = posts.filter(p => p.status !== 'cancelled');

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="md" isCentered scrollBehavior="inside">
      <ModalOverlay backdropFilter="blur(6px)" />
      <ModalContent bg="muted" borderColor="border" borderWidth="1px" color="text">
        <ModalHeader fontSize="lg" fontWeight={700}>Schedule {noun}</ModalHeader>
        <ModalCloseButton />
        <ModalBody>
          {!grant && !grantError && (
            <HStack py={6} justify="center"><Spinner size="sm" /><Text fontSize="sm">Checking your account…</Text></HStack>
          )}

          {grant && !grant.granted && (
            <VStack align="stretch" spacing={3} fontSize="sm">
              <Text>
                To publish while you are away, Snapie posts the {noun} for you at the time you pick. That needs your
                permission once: you add <b>@{grant.scheduler}</b> as a posting authority on your Hive account.
              </Text>
              <Box borderWidth="1px" borderColor="border" borderRadius="md" p={3}>
                <Text fontWeight={600} mb={1}>What this allows</Text>
                <Text>Posting, voting and similar social actions for your account.</Text>
                <Text fontWeight={600} mt={2} mb={1}>What it can never do</Text>
                <Text>Move, send or power down your funds, or change your keys.</Text>
                <Text mt={2} color="overlay.600">
                  You can remove it any time from your wallet&apos;s account authorities.
                </Text>
              </Box>
              {isSnapieMode ? (
                <Text color="overlay.600">
                  Enabling scheduling needs a Hive wallet (Keychain, HiveSigner, HiveAuth…). Log in with one to turn it on.
                </Text>
              ) : (
                <Text color="overlay.600">Your wallet will ask for your active key to approve this.</Text>
              )}
            </VStack>
          )}

          {grant?.granted && (
            <VStack align="stretch" spacing={4}>
              <FormControl isRequired>
                <FormLabel fontSize="sm">Publish at</FormLabel>
                <Input
                  type="datetime-local"
                  value={publishAt}
                  min={minValue}
                  max={maxValue}
                  onChange={e => setPublishAt(e.target.value)}
                />
                <FormHelperText>Your local time. Up to 30 days ahead.</FormHelperText>
              </FormControl>

              {visiblePosts.length > 0 && (
                <Box>
                  <Text fontSize="sm" fontWeight={600} mb={2}>Your scheduled snaps and posts</Text>
                  <VStack align="stretch" spacing={2}>
                    {visiblePosts.map(p => (
                      <HStack key={p.id} borderWidth="1px" borderColor="border" borderRadius="md" p={2} align="start" spacing={3}>
                        <Box flex="1" minW={0}>
                          <Text fontSize="sm" noOfLines={2}>{p.kind === 'post' && <Text as="span" fontWeight={600}>Post · </Text>}{preview(p)}</Text>
                          <Text fontSize="xs" color={p.status === 'failed' ? 'red.400' : 'overlay.600'}>
                            {STATUS_LABEL[p.status]} · {new Date(p.publishAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                            {p.status === 'failed' && p.lastError === 'scheduler_not_authorized' && ' · posting authority was removed'}
                          </Text>
                        </Box>
                        {p.status === 'pending' && (
                          <Button size="xs" variant="ghost" onClick={() => handleCancel(p.id)}>Cancel</Button>
                        )}
                        {p.status === 'published' && (
                          <Button size="xs" variant="ghost" as="a" href={`/@${username}/${p.permlink}`}>View</Button>
                        )}
                      </HStack>
                    ))}
                  </VStack>
                </Box>
              )}
            </VStack>
          )}

          {grantError && <Text mt={3} fontSize="sm" color="red.400">{grantError}</Text>}
        </ModalBody>
        <ModalFooter gap={2}>
          <Button variant="ghost" onClick={onClose} size="sm">Close</Button>
          {grant && !grant.granted && !isSnapieMode && (
            <Button colorScheme="blue" size="sm" onClick={handleGrant} isLoading={granting} loadingText="Waiting for approval">
              Enable scheduling
            </Button>
          )}
          {grant?.granted && (
            <Button colorScheme="blue" size="sm" onClick={handleSchedule} isLoading={submitting} isDisabled={!publishAt}>
              Schedule
            </Button>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
