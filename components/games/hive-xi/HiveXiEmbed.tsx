'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, Flex, Text } from '@chakra-ui/react';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useLoginModal } from '@/contexts/LoginModalContext';
import { ensureSessionToken, fetchWithStoredSession, storedSessionToken } from '@/lib/points/client';
import { HIVE_XI_IDENTITY_PATH, HIVE_XI_ORIGIN, hiveXiEmbedUrl, isValidHiveXiNonce } from '@/lib/games/hiveXi';

type Status = 'guest' | 'connecting' | 'connected' | 'error';
type OutgoingMessage =
  | { type: 'hivexi:connect' }
  | { type: 'hivexi:identity'; token: string | null }
  | { type: 'hivexi:logout' };

const HANDSHAKE_TIMEOUT_MS = 10_000;

/**
 * The Hive XI iframe and the identity handshake with it.
 *
 *   iframe → `hivexi:ready { nonce }`      on load, and after every `connect`
 *   parent → `hivexi:identity { token }`   signed ticket, or null for a guest
 *   parent → `hivexi:connect`              "send me a fresh nonce"
 *   parent → `hivexi:logout`               logged out, or switched account
 *
 * Nonces are single-use and expire, so a user who connects long after the page
 * loaded needs a new one. The Snapie session token never goes to the iframe,
 * and only the Connect button may open a wallet prompt.
 */
export function HiveXiEmbed() {
  const { username } = useCurrentUser();
  const { openLoginModal } = useLoginModal();
  const [src, setSrc] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('guest');

  const frame = useRef<HTMLIFrameElement>(null);
  const user = useRef<string | null>(null);
  const frameReady = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped by anything that makes an identity request in flight out of date.
  const attempt = useRef(0);

  const post = useCallback((message: OutgoingMessage) => {
    frame.current?.contentWindow?.postMessage(message, HIVE_XI_ORIGIN);
  }, []);

  const stopTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const startHandshake = useCallback(() => {
    stopTimer();
    setStatus('connecting');
    timer.current = setTimeout(() => setStatus('error'), HANDSHAKE_TIMEOUT_MS);
    // Before its first `ready` the iframe has no listener; that `ready` starts the exchange.
    if (frameReady.current) post({ type: 'hivexi:connect' });
  }, [post, stopTimer]);

  // The hostname is only known in the browser, so the server renders no iframe.
  useEffect(() => setSrc(hiveXiEmbedUrl(window.location.hostname)), []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== HIVE_XI_ORIGIN || event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: unknown; nonce?: unknown } | null;
      if (data?.type !== 'hivexi:ready' || !isValidHiveXiNonce(data.nonce)) return;

      frameReady.current = true;
      stopTimer();
      const current = ++attempt.current;
      let token: string | null = null;
      let failed = false;
      if (user.current) {
        try {
          const res = await fetchWithStoredSession(user.current, HIVE_XI_IDENTITY_PATH, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nonce: data.nonce }),
          });
          if (res?.ok) token = ((await res.json()) as { token: string }).token;
          else failed = !!res && res.status !== 401;
        } catch {
          failed = true;
        }
      }
      // The account changed, or a newer `ready` arrived, while we waited.
      if (current !== attempt.current) return;
      post({ type: 'hivexi:identity', token });
      setStatus(token ? 'connected' : failed ? 'error' : 'guest');
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopTimer();
    };
  }, [post, stopTimer]);

  useEffect(() => {
    const previous = user.current;
    if (previous === username) return;
    user.current = username;
    attempt.current++;
    stopTimer();
    setStatus('guest');
    if (!frameReady.current) return;
    if (previous) post({ type: 'hivexi:logout' });
    if (username && storedSessionToken(username)) startHandshake();
  }, [username, post, startHandshake, stopTimer]);

  const connect = async () => {
    if (!username) {
      openLoginModal();
      return;
    }
    setStatus('connecting');
    // Sign first, then ask for the nonce, so it can't expire behind a wallet prompt.
    const session = await ensureSessionToken(username, { signTitle: 'Connect to Hive XI' });
    if (user.current !== username) return;
    if (session) startHandshake();
    else setStatus('guest');
  };

  return (
    <Flex direction="column" gap={3}>
      <Flex align="center" justify="space-between" gap={3} minH="44px">
        <Text fontSize="sm" color="fg.muted" role="status">
          {status === 'connected'
            ? `Connected as @${username}`
            : status === 'error'
              ? 'Could not connect to Hive XI. Please try again.'
              : 'Playing as a guest. Connect to manage your club.'}
        </Text>
        {status !== 'connected' && (
          <Button minH="44px" flexShrink={0} colorScheme="orange" onClick={connect} isLoading={status === 'connecting'} loadingText="Connecting">
            {username ? 'Connect' : 'Log in'}
          </Button>
        )}
      </Flex>
      <Box
        h={{ base: 'calc(100dvh - 250px)', sm: 'calc(100dvh - 130px)' }}
        minH="420px"
        borderRadius="md"
        overflow="hidden"
        bg="blackAlpha.500"
      >
        {src && (
          <iframe
            ref={frame}
            src={src}
            title="Hive XI"
            sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
            allow="clipboard-write"
            style={{ width: '100%', height: '100%', border: 0 }}
          />
        )}
      </Box>
      <Text fontSize="xs" color="fg.muted">
        Hive XI is made, hosted and supported by its own team.
      </Text>
    </Flex>
  );
}
