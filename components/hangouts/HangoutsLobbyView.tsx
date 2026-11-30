'use client';
import { useEffect, useRef, useState } from 'react';
// Deep paths, not the package barrel. The barrel re-exports the LiveKit room
// UI, and this page only needs the lobby. A barrel import pulled LiveKit into
// the hangouts route (and into every page that prefetched it).
import { HangoutsProvider } from '@snapie/hangouts-react/dist/context/HangoutsProvider.js';
import { RoomLobby } from '@snapie/hangouts-react/dist/components/lobby/RoomLobby.js';
import type { Room } from '@snapie/hangouts-react';
import '@snapie/hangouts-react/src/styles/hangouts.css';
import '@/app/hangouts/overrides.css';
import { useHangout } from '@/contexts/HangoutContext';
import { useAioha } from '@/lib/aioha/facade-react-ui';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useHangoutsAiohaAdapter } from '@/hooks/useHangoutsAiohaAdapter';
import { snapieHangoutComposer } from '@/lib/utils/composerSdk';
import { getLastSnapsContainer, signAndBroadcastWithKeychain } from '@/lib/hive/client-functions';
import { providerSignPrompt } from '@/lib/utils/aiohaProviderUi';
import { useToast, Center, VStack, Text, Spinner, Button, Flex, useDisclosure } from '@chakra-ui/react';
import ScheduleEventModal from './ScheduleEventModal';
import MyEventsPanel from './MyEventsPanel';
import type { HangoutsEvent } from '@snapie/hangouts-core';

import { IMAGE_SERVER_API_KEY } from '@/lib/env';

const API_URL = process.env.NEXT_PUBLIC_HANGOUTS_API_URL!;
const LK_URL = process.env.NEXT_PUBLIC_LIVEKIT_URL || 'wss://livekit.3speak.tv';

interface HangoutsLobbyViewProps {
  // When set, auto-opens the room modal on mount (deep-link route).
  roomName?: string;
}

function AuthLobby({ user }: { user: string }) {
  const { openRoom } = useHangout();
  const toast = useToast();
  const isCreating = useRef(false);
  const { isOpen: isScheduleOpen, onOpen: onScheduleOpen, onClose: onScheduleClose } = useDisclosure();
  const [eventsRefreshKey, setEventsRefreshKey] = useState(0);

  const handleRoomCreated = async (room: Room, options?: { notifyOnHive: boolean }) => {
    isCreating.current = true;

    // Open the room immediately — the announcement runs in the background.
    openRoom(room.name);

    // Honor the host's "Announce on Hive" checkbox from the create dialog.
    if (options && options.notifyOnHive === false) {
      isCreating.current = false;
      return;
    }

    try {
      const { author: parentAuthor, permlink: parentPermlink } = await getLastSnapsContainer();

      const body = `🎙️ ${room.title}\n\nhttps://hangout.3speak.tv/room/${room.name}`;

      const result = snapieHangoutComposer.build({
        author: user,
        body,
        parentAuthor,
        parentPermlink,
        images: room.backgroundImage ? [room.backgroundImage] : undefined,
        // OpenAttribute marker — see internal-docs/open-attribute-snapie-setup.md
        metadata: { 'snapie.snap': {} },
      });

      const response = await signAndBroadcastWithKeychain(user, result.operations, 'posting');

      if (response.success) {
        toast({
          title: 'Hangout announced!',
          description: 'Your hangout was shared to the feed',
          status: 'success',
          duration: 3000,
        });
      } else {
        toast({
          title: 'Announcement failed',
          description: response.error || 'Could not post to feed',
          status: 'warning',
          duration: 5000,
        });
      }
    } catch (err) {
      console.error('Failed to post hangout announcement:', err);
      toast({
        title: 'Announcement failed',
        description: 'Could not post to feed, but your room is live',
        status: 'warning',
        duration: 5000,
      });
    } finally {
      isCreating.current = false;
    }
  };

  const handleJoinRoom = (name: string) => {
    if (isCreating.current) return;
    openRoom(name);
  };

  const handleEventCreated = (_event: HangoutsEvent) => {
    setEventsRefreshKey(k => k + 1);
  };

  return (
    <>
      <RoomLobby
        onJoinRoom={handleJoinRoom}
        onRoomCreated={handleRoomCreated}
      />
      <Flex justify="center" mt={3} mb={1}>
        <Button
          size="sm"
          variant="ghost"
          colorScheme="blue"
          fontSize="xs"
          onClick={onScheduleOpen}
        >
          + Schedule a future OpenPod
        </Button>
      </Flex>
      <MyEventsPanel username={user} refreshKey={eventsRefreshKey} />
      <ScheduleEventModal
        isOpen={isScheduleOpen}
        onClose={onScheduleClose}
        onCreated={handleEventCreated}
      />
    </>
  );
}

function GuestLobby() {
  const { openRoom } = useHangout();
  return (
    <RoomLobby
      onJoinRoom={openRoom}
      allowGuestBrowse
    />
  );
}

export default function HangoutsLobbyView(props: HangoutsLobbyViewProps) {
  // CI and any build without NEXT_PUBLIC_HANGOUTS_API_URL used to skip this
  // tree entirely (the layout bailed out of SSR). Now that the page renders
  // on the server, constructing HangoutsApiClient with an empty base URL
  // throws. Show a plain fallback instead of failing the build.
  if (!API_URL) {
    return (
      <Center p={12}>
        <Text color="primary" fontSize="sm">Hangouts are not configured.</Text>
      </Center>
    );
  }
  return <ConfiguredHangoutsLobby {...props} />;
}

function ConfiguredHangoutsLobby({ roomName }: HangoutsLobbyViewProps) {
  const { aioha } = useAioha();
  const { username: user, isSnapie } = useCurrentUser();
  const aiohaAdapter = useHangoutsAiohaAdapter();
  const { openRoom, sessionToken, sessionLoading, error, retryLogin } = useHangout();

  // Lazy-sign on landing — the context no longer auto-signs on user change.
  useEffect(() => {
    if (user && !sessionToken && !sessionLoading && !error) {
      retryLogin(user).catch(() => {});
    }
  }, [user, sessionToken, sessionLoading, error, retryLogin]);

  // Deep link: /hangouts/:roomName auto-opens the modal on mount. Tracked so
  // closing the modal doesn't reopen on the next render (the URL still
  // carries the param). A fresh nav to a different room name re-fires.
  const openedDeepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!roomName) return;
    if (openedDeepLinkRef.current === roomName) return;
    openedDeepLinkRef.current = roomName;
    openRoom(roomName);
  }, [roomName, openRoom]);

  // Unauthenticated visitors: public listen-only browse via the SDK's
  // /listen endpoint, with a sign-in nudge at the bottom.
  if (!user) {
    return (
      <div data-hh-theme="dark">
        <HangoutsProvider
          apiBaseUrl={API_URL}
          livekitServerUrl={LK_URL}
          imageServerApiKey={IMAGE_SERVER_API_KEY}
          aioha={aiohaAdapter}
        >
          <GuestLobby />
        </HangoutsProvider>
        <Center p={6}>
          <Text color="primary" fontSize="sm">
            Sign in with Hive to host a room.
          </Text>
        </Center>
      </div>
    );
  }

  if (error) {
    return (
      <Center p={12}>
        <VStack spacing={3}>
          <Text fontSize="xl" fontWeight="bold" color="text">Connection Failed</Text>
          <Text color="primary">{error}</Text>
          <Button colorScheme="blue" onClick={() => retryLogin(user).catch(() => {})}>Retry</Button>
        </VStack>
      </Center>
    );
  }

  // Wait for the hangouts session token. Keep the lobby title in the HTML so
  // LCP is not a spinner. HiveAuth in particular silently waits on a phone
  // push otherwise — surface which wallet to look at.
  if (sessionLoading || !sessionToken) {
    const currentProvider = aioha?.getCurrentProvider?.() ?? null;
    const signPrompt = isSnapie ? 'Signing in with Snapie…' : providerSignPrompt(currentProvider);
    return (
      <div data-hh-theme="dark" className="hh-lobby">
        <h1 className="hh-lobby__title">OpenPods Rooms</h1>
        <Center p={12}>
          <VStack spacing={3}>
            <Spinner size="lg" color="primary" />
            <Text fontSize="sm" color="primary" textAlign="center">{signPrompt}</Text>
          </VStack>
        </Center>
      </div>
    );
  }

  return (
    <div data-hh-theme="dark">
      <HangoutsProvider
        apiBaseUrl={API_URL}
        livekitServerUrl={LK_URL}
        sessionToken={sessionToken}
        username={user}
        imageServerApiKey={IMAGE_SERVER_API_KEY}
        aioha={aiohaAdapter}
      >
        <AuthLobby user={user} />
      </HangoutsProvider>
    </div>
  );
}
