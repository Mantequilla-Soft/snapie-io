'use client';

import { useEffect } from 'react';
import { Box, Button, Flex, Text } from '@chakra-ui/react';
import { claimStaleDeployReload, isStaleDeployError } from '@/lib/utils/staleDeployReload';

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Old build in this tab meeting files from a newer deploy. Reload once.
    if (!isStaleDeployError(error)) return;
    let storage: Storage | null = null;
    try {
      storage = window.sessionStorage;
    } catch {
      // Blocked storage: claimStaleDeployReload returns false for null.
    }
    if (claimStaleDeployReload(storage)) {
      window.location.reload();
    }
  }, [error]);

  return (
    <Flex minH="60vh" align="center" justify="center" p={8}>
      <Box textAlign="center" maxW="400px">
        <Text fontSize="xl" fontWeight="bold" mb={2}>Something went wrong</Text>
        <Text fontSize="sm" opacity={0.6} mb={6}>
          {error?.message || 'An unexpected error occurred.'}
        </Text>
        <Button onClick={reset} size="sm">Try again</Button>
      </Box>
    </Flex>
  );
}
