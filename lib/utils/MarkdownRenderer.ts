/**
 * Markdown Renderer for Snapie.io
 * 
 * Uses @snapie/renderer SDK for Hive blockchain markdown rendering
 * with 3Speak, IPFS, and media embed support
 */

import { createHiveRenderer, HiveRendererContext, HiveRendererOptions } from '@snapie/renderer';
import { rewriteHtmlImageSrcs } from '@/lib/images/markdownImages';
import { applyPostImageLayout } from '@/lib/images/postImageLayout';
import { renderWithSpoilers } from '@/lib/utils/spoilers';
import type { ImageSizeMap } from '@/lib/images/imageDimensions.shared';

// Custom configuration for Snapie.io
const snapieRendererOptions: Partial<HiveRendererOptions> = {
    // Use Snapie's internal link format
    usertagUrlFn: (account: string) => `/@${account}`,
    hashtagUrlFn: (hashtag: string) => `/explore/${hashtag}`,
    
    // IPFS gateways - 3Speak is default, with fallbacks
    // (SDK defaults to 3speak.tv with skatehive + cloudflare + ipfs.io fallbacks)
    // Only override if you need different gateways
    
    // Add snapie.io as a recognized Hive frontend
    additionalHiveFrontends: ['snapie.io'],
    
    // Standard asset sizes
    assetsWidth: 540,
    assetsHeight: 380,

    enableHivemoji: true,
    hivemojiBaseUrl: 'https://hivemoji.hivelytics.io',
};

// Create the configured renderer
const render = createHiveRenderer(snapieRendererOptions);

export interface MarkdownRenderOptions {
    defaultEmojiOwner?: string;
    /**
     * Optional width/height map keyed by the original (unproxied) image URL.
     * Only images listed here get width/height and srcset; pass it only from
     * the post detail column (the default `sizes` hint assumes that column).
     */
    imageDimensions?: ImageSizeMap;
    /** `sizes` hint for responsive images; defaults to the post column. */
    imageSizes?: string;
}

/**
 * Renders Hive markdown content to sanitized HTML
 * 
 * @param markdown - Raw markdown content from Hive blockchain
 * @param options - Render context (e.g., emoji owner)
 * @returns Sanitized HTML string safe for rendering
 */
export default function markdownRenderer(
    markdown: string,
    options: MarkdownRenderOptions = {}
): string {
    const context: HiveRendererContext = {
        defaultEmojiOwner: options.defaultEmojiOwner
    };
    // HTML <img> tags, bare image URLs, and hivemoji stay in this string.
    // Markdown images that separateContent lifts into MediaRenderer are not
    // in it. Hive photos point at images.hive.blog; other photos at /img.
    // width/height and srcset/sizes are added after the rewrite, only for
    // images with known dimensions, so the layout can reserve space and
    // phones get a smaller file.
    return applyPostImageLayout(
        rewriteHtmlImageSrcs(renderWithSpoilers(markdown, (part) => render(part, context))),
        options.imageDimensions,
        options.imageSizes,
    );
}

// Also export the renderer for direct use if needed
export { render as snapieRenderer };
