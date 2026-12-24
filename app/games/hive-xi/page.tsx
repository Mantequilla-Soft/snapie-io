'use client';
import { Box, Flex, Heading, Link as ChakraLink, Text } from '@chakra-ui/react';
import NextLink from 'next/link';
import { HiveXiEmbed } from '@/components/games/hive-xi/HiveXiEmbed';
import { HIVE_XI_FEATURE_FLAG } from '@/lib/games/hiveXi';
import { GAMES_FEATURE_FLAG } from '@/lib/points/config';

export default function HiveXiPage() {
  if (!GAMES_FEATURE_FLAG || !HIVE_XI_FEATURE_FLAG) {
    return (
      <Box p={8} textAlign="center">
        <Heading>Hive XI</Heading>
        <Text mt={4} color="fg.muted">
          Not available yet
        </Text>
      </Box>
    );
  }

  return (
    <Box px={{ base: 3, sm: 4 }} py={3}>
      <Flex align="center" justify="space-between" mb={2}>
        <Heading size="md">Hive XI</Heading>
        <ChakraLink as={NextLink} href="/games" color="accent">
          ← Back to Games
        </ChakraLink>
      </Flex>
      <HiveXiEmbed />
    </Box>
  );
}
