import { Box, Text, Flex, Link, Spinner } from '@chakra-ui/react';
import { blogCardImageUrls, parseBlogMetadata } from '@/lib/blog/cardImages';
import { Avatar } from '@/components/shared/Avatar';
import { MoodBadgeIcon } from '@/components/shared/MoodBadgeIcon';
import { useMoodBadges } from '@/hooks/useMoodBadges';
import React, { useState, useMemo } from 'react';
import { Discussion } from '@hiveio/dhive';
import { getPostDate } from '@/lib/utils/GetPostDate';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import InteractionBar from '@/components/shared/InteractionBar';
import TopicSearchBadge from '@/components/shared/TopicSearchBadge';
import type { PostDiscoveryReason } from '@/lib/discovery/postInterestPool';
import { decodeHtmlEntities } from '@/lib/utils/htmlEntities';
import BlogCardHero from '@/components/blog/BlogCardHero';

interface PostCardProps {
    post: Discussion & { discoveryReason?: PostDiscoveryReason };
    compact?: boolean;
    /** First image loads eagerly. The blog grid sets this on the first card. */
    priorityImage?: boolean;
}

export default function PostCard({ post, compact = false, priorityImage = false }: PostCardProps) {
    const { title, author, body, json_metadata, created } = post;
    const postDate = getPostDate(created);
    const metadata = useMemo(() => parseBlogMetadata(json_metadata), [json_metadata]);
    const safeBody = typeof body === 'string' ? body : '';
    const postHref = `/@${encodeURIComponent(author || '')}/${encodeURIComponent(post.permlink || '')}`;
    const router = useRouter();
    const [isNavigating, setIsNavigating] = useState(false);
    const { getEquippedBadge } = useMoodBadges();
    const imageUrls = useMemo(() => blogCardImageUrls(body, metadata), [body, metadata]);

    function navigateToPost(e: React.MouseEvent) {
        e.preventDefault();
        setIsNavigating(true);
        router.push(postHref);
    }
    // Plain-text excerpt — strips markdown/HTML markup rather than just
    // hiding image/link syntax, matching the mobile app's BlogCard
    // (hivesnaps/app/components/BlogCard.tsx:buildExcerpt) so the same post
    // doesn't show stray `#`/`**`/`` ` ``/`>` characters here that mobile
    // already cleans up. Also strips bare (non-markdown) URLs and
    // `---`/`***` horizontal-rule dividers — neither the web nor mobile
    // regex handled these, and video-embed posts (e.g. a raw 3speak embed
    // link followed by "---") rendered the raw link right in the excerpt,
    // confirmed live. The image/link regexes tolerate stray whitespace
    // around `!`/`[`/`]`/`(` — real post bodies aren't always clean
    // `![alt](url)`; a "! [alt] (url)" variant (space after `!`, space
    // before `(`) was found live and broke the tighter version of this
    // regex, leaking the raw markdown fragment into the excerpt. Also
    // strips markdown table pipes (`|`) — a post built around a table
    // (e.g. an image gallery laid out as `| ![img](url) |` rows) otherwise
    // leaves literal `|` characters and `| - |` separator-row artifacts in
    // the excerpt once the cell contents themselves are stripped away.
    const strippedSnippet = safeBody
        .replace(/<[^>]*>/g, ' ')
        .replace(/!\s*\[[^\]]*]\s*\([^)]*\)/g, ' ')
        .replace(/\[([^\]]+)\]\s*\(([^)]*)\)/g, '$1')
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/[-*_]{3,}/g, ' ')
        .replace(/\|/g, ' ')
        .replace(/#{1,6}\s*/g, '')
        .replace(/[*_~`>]/g, '');
    const snippet = decodeHtmlEntities(strippedSnippet).replace(/\s+/g, ' ').trim();

    const [visibleImages, setVisibleImages] = useState<number>(3);

    // **Function to load more slides**
    function handleSlideChange(swiper: any) {
        // Check if user is reaching the end of currently visible images
        if (swiper.activeIndex === visibleImages - 1 && visibleImages < imageUrls.length) {
            setVisibleImages((prev) => Math.min(prev + 3, imageUrls.length)); // Load 3 more slides
        }
    }

    return (
        <Box
            boxShadow="md"
            border="tb1"
            borderRadius="10px"
            overflow="hidden"
            bg="surface"
            p={4}
            display="flex"
            flexDirection="column"
            backdropFilter="blur(16px)"
            transition="all 0.18s ease"
            _hover={{ transform: 'translateY(-2px)', boxShadow: 'lg', borderColor: 'rgba(28, 161, 241, 0.34)' }}
            position="relative"
            opacity={isNavigating ? 0.7 : 1}
        >
            {isNavigating && (
                <Box
                    position="absolute"
                    inset={0}
                    zIndex={10}
                    display="flex"
                    alignItems="center"
                    justifyContent="center"
                    borderRadius="10px"
                    pointerEvents="none"
                >
                    <Spinner color="primary" size="lg" />
                </Box>
            )}
            <Flex justifyContent="space-between" alignItems="center">
                <Flex alignItems="center">
                    <Avatar
                        size="sm"
                        username={author}
                        overlay={
                            getEquippedBadge(author)
                                ? <MoodBadgeIcon sku={getEquippedBadge(author)!} username={author} size="16px" />
                                : undefined
                        }
                    />
                    <Box ml={3}>
                        <Text fontWeight="medium" fontSize="sm">
                            <Link as={NextLink} href={`/@${author}`}>@{author}</Link>
                        </Text>
                        <Text fontSize="sm" color="primary">
                            {postDate}
                        </Text>
                    </Box>
                </Flex>
                {post.discoveryReason === 'topic-search' && <TopicSearchBadge />}
            </Flex>

            {/* Content Section */}
            <Box display="flex" flexDirection="column" mt={3} cursor="pointer">
                <Text
                    as="a"
                    href={postHref}
                    onClick={navigateToPost}
                    fontWeight="bold"
                    fontSize="lg"
                    textAlign="left"
                    mb={2}
                    noOfLines={compact ? 2 : 1}
                    _hover={{ textDecoration: 'underline', textUnderlineOffset: '3px' }}
                >
                    {title || 'Untitled post'}
                </Text>
                {snippet && (
                    <Text
                        as="a"
                        href={postHref}
                        onClick={navigateToPost}
                        fontSize="sm"
                        color="text"
                        opacity={0.82}
                        noOfLines={compact ? 3 : 2}
                        mb={3}
                        _hover={{ opacity: 1 }}
                    >
                        {snippet}
                    </Text>
                )}
            {imageUrls.length > 0 && !compact && (
                <BlogCardHero
                    imageUrls={imageUrls}
                    visibleImages={visibleImages}
                    postHref={postHref}
                    title={title || ''}
                    onNavigate={navigateToPost}
                    onSlideChange={handleSlideChange}
                    priority={priorityImage}
                />
            )}
        </Box>

            {/* Interaction Bar */}
            <Box mt={3} opacity={compact ? 0.92 : 1}>
                <InteractionBar post={post} showShare={false} />
            </Box>
        </Box>
    );
}
