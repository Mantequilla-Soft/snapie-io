'use client';
import {
  Modal, ModalOverlay, ModalContent, ModalHeader, ModalBody, ModalFooter, ModalCloseButton,
  Button, FormControl, FormLabel, FormHelperText, Input, VStack, HStack, Text, Spinner, Box, useToast,
} from '@chakra-ui/react';
import { useEffect, useState } from 'react';
import {
  checkSchedulerGrant, grantSchedulerAuthority, scheduleSnap, type SchedulerGrant,
} from '@/lib/scheduledPosts/client';
import ScheduledPostsList from '@/components/shared/ScheduledPostsList';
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

export default function ScheduleModal({ kind = 'snap', isOpen, onClose, username, buildOperations, onScheduled }: ScheduleModalProps) {
  const toast = useToast();
  const noun = kind === 'post' ? 'post' : 'snap';
  const [grant, setGrant] = useState<SchedulerGrant | null>(null);
  const [grantError, setGrantError] = useState<string | null>(null);
  const [granting, setGranting] = useState(false);
  const [publishAt, setPublishAt] = useState(defaultPublishTime);
  const [submitting, setSubmitting] = useState(false);
  const [isSnapieMode, setIsSnapieMode] = useState(false);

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
      })
      .catch(() => { if (!cancelled) setGrantError('Could not read your account from Hive. Try again in a moment.'); });
    return () => { cancelled = true; };
  }, [isOpen, username]);

  async function handleGrant() {
    if (!grant) return;
    setGranting(true);
    setGrantError(null);
    try {
      const ok = await grantSchedulerAuthority(username, grant);
      if (ok) {
        setGrant({ ...grant, granted: true });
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

  const now = Date.now();
  const minValue = toLocalInputValue(new Date(now + 3 * 60 * 1000));
  const maxValue = toLocalInputValue(new Date(now + 30 * 24 * 60 * 60 * 1000));

  return (
    // Stay open while the request is in flight: closing would free the composer,
    // and the success callback would then clear whatever was typed after.
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!submitting) onClose(); }}
      closeOnEsc={!submitting}
      closeOnOverlayClick={!submitting}
      size="md"
      isCentered
      scrollBehavior="inside"
    >
      <ModalOverlay backdropFilter="blur(6px)" />
      <ModalContent bg="muted" borderColor="border" borderWidth="1px" color="text">
        <ModalHeader fontSize="lg" fontWeight={700}>Schedule {noun}</ModalHeader>
        <ModalCloseButton isDisabled={submitting} />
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

              <ScheduledPostsList username={username} variant="compact" />
            </VStack>
          )}

          {grantError && <Text mt={3} fontSize="sm" color="red.400">{grantError}</Text>}
        </ModalBody>
        <ModalFooter gap={2}>
          <Button variant="ghost" onClick={onClose} size="sm" isDisabled={submitting}>Close</Button>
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
