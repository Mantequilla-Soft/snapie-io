/**
 * @snapie/renderer
 * 
 * A configurable Hive blockchain markdown renderer with support for:
 * - 3Speak video/audio embeds
 * - IPFS content handling
 * - Hive frontend URL conversion
 * - XSS protection via DOMPurify
 */

import { DefaultRenderer } from "@hiveio/content-renderer";
import DOMPurify from 'isomorphic-dompurify';
import { canonicalSpeakAudioUrl } from './speakAudio';

export { canonicalSpeakAudioUrl };

/**
 * Configuration options for the Hive markdown renderer
 */
export interface HiveRendererOptions {
    /** Base URL for relative links (default: "https://hive.blog/") */
    baseUrl?: string;
    
    /** 
     * Primary IPFS gateway URL (default: "https://ipfs.3speak.tv")
     * This is used for rendering IPFS content
     */
    ipfsGateway?: string;
    
    /**
     * Fallback IPFS gateways to try if primary fails
     * Default: ["https://ipfs.skatehive.app", "https://cloudflare-ipfs.com", "https://ipfs.io"]
     */
    ipfsFallbackGateways?: string[];
    
    /** Function to transform user mentions to URLs (default: (account) => "/@" + account) */
    usertagUrlFn?: (account: string) => string;
    
    /** Function to transform hashtags to URLs (default: (hashtag) => "/trending/" + hashtag) */
    hashtagUrlFn?: (hashtag: string) => string;
    
    /** Additional Hive frontends to recognize for URL conversion */
    additionalHiveFrontends?: string[];
    
    /** Whether to convert Hive frontend URLs to internal links (default: true) */
    convertHiveUrls?: boolean;
    
    /** Internal URL prefix for converted Hive links (default: "") - e.g., "" produces "/@author/permlink" */
    internalUrlPrefix?: string;
    
    /** Asset dimensions */
    assetsWidth?: number;
    assetsHeight?: number;
    
    /** Custom image proxy function */
    imageProxyFn?: (url: string) => string;

    /** Enable rendering :emoji: tokens as Hivemoji images (default: false) */
    enableHivemoji?: boolean;

    /** Base URL for the Hivemoji API (default: "https://hivemoji.hivelytics.io") */
    hivemojiBaseUrl?: string;

    /** Fallback owner for :emoji: tokens when no owner is provided */
    hivemojiDefaultOwner?: string;
}

/**
 * Per-render context options
 */
export interface HiveRendererContext {
    /** Default owner to resolve :emoji: tokens (usually the post author) */
    defaultEmojiOwner?: string;
}

/**
 * Default IPFS gateways in order of preference
 * 3Speak is primary since it's optimized for Hive content
 */
const DEFAULT_IPFS_GATEWAY = "https://ipfs.3speak.tv";
const DEFAULT_IPFS_FALLBACKS = [
    "https://ipfs.skatehive.app",
    "https://cloudflare-ipfs.com",
    "https://ipfs.io"
];
const DEFAULT_HIVEMOJI_BASE_URL = "https://hivemoji.hivelytics.io";
const HIVEMOJI_REGEX = /:([a-z0-9._-]+\/)?([a-z0-9._-]{1,32}):/gi;
const HIVEMOJI_SKIP_TAGS = new Set([
    'script',
    'style',
    'textarea',
    'code',
    'pre',
    'kbd',
    'samp'
]);

/** Module/window-level cache of Hivemoji srcs that already 404'd — remounts skip the request. */
const HIVEMOJI_MISS_CACHE_KEY = '__snapieHivemojiMissCache';
const HIVEMOJI_MISS_APPLY_KEY = '__snapieHivemojiMissApply';

function getHivemojiMissCache(): Set<string> {
    const root = globalThis as typeof globalThis & {
        [HIVEMOJI_MISS_CACHE_KEY]?: Set<string>;
    };
    if (!root[HIVEMOJI_MISS_CACHE_KEY]) {
        root[HIVEMOJI_MISS_CACHE_KEY] = new Set<string>();
    }
    return root[HIVEMOJI_MISS_CACHE_KEY];
}

function rememberHivemojiMiss(src: string): void {
    if (!src) return;
    const cache = getHivemojiMissCache();
    cache.add(src);
    // Image-proxy rewrites change the img src; also record the upstream
    // Hivemoji URL so the next render can skip before another request fires.
    try {
        const parsed = new URL(src, 'https://placeholder.invalid');
        const upstream = parsed.searchParams.get('url');
        if (upstream) cache.add(upstream);
    } catch {
        // Ignore unparseable srcs.
    }
}

function hasHivemojiMiss(src: string): boolean {
    return getHivemojiMissCache().has(src);
}

function missReplacementEnabled(): boolean {
    return Boolean((globalThis as typeof globalThis & { [HIVEMOJI_MISS_APPLY_KEY]?: boolean })[HIVEMOJI_MISS_APPLY_KEY]);
}

/** Test helper: seed the miss cache without loading an image. */
export function markHivemojiMissForTests(src: string): void {
    rememberHivemojiMiss(src);
}

/** Test helper: clear remembered misses between cases. */
export function clearHivemojiMissCacheForTests(): void {
    getHivemojiMissCache().clear();
    delete (globalThis as typeof globalThis & { [HIVEMOJI_MISS_APPLY_KEY]?: boolean })[HIVEMOJI_MISS_APPLY_KEY];
}

/**
 * Test helper: let later renders omit known misses. Production turns this on
 * only after hydration, so the first client render still matches the server.
 */
export function enableHivemojiMissReplacementForTests(): void {
    (globalThis as typeof globalThis & { [HIVEMOJI_MISS_APPLY_KEY]?: boolean })[HIVEMOJI_MISS_APPLY_KEY] = true;
}

function showHivemojiFallback(img: HTMLImageElement): void {
    rememberHivemojiMiss(img.getAttribute('src') || img.currentSrc || img.src);
    img.style.display = 'none';
    const parent = img.parentElement;
    if (!parent) return;
    parent.classList.add('hivemoji--fallback');
    const text = parent.querySelector('.hivemoji__text');
    if (text instanceof HTMLElement) text.style.display = 'inline';
}

let hivemojiMissHandlerInstalled = false;

/**
 * Record Hivemoji 404s from a capturing document listener and, after this
 * runs, omit those URLs from later renders. Called from a client effect so
 * it cannot change the HTML React is hydrating. `onerror` stays forbidden.
 */
export function installHivemojiMissHandler(): void {
    if (hivemojiMissHandlerInstalled || typeof document === 'undefined') return;
    hivemojiMissHandlerInstalled = true;
    enableHivemojiMissReplacementForTests();
    document.addEventListener('error', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLImageElement)) return;
        if (!target.classList.contains('hivemoji__img')) return;
        showHivemojiFallback(target);
    }, true);
    document.querySelectorAll('img.hivemoji__img').forEach((node) => {
        if (!(node instanceof HTMLImageElement)) return;
        if (node.complete && node.naturalWidth === 0 && node.getAttribute('src')) {
            showHivemojiFallback(node);
        }
    });
}

/**
 * Default Hive frontends recognized for URL conversion
 */
const DEFAULT_HIVE_FRONTENDS = [
    'peakd.com',
    'ecency.com',
    'hive.blog',
    'hiveblog.io',
    'leofinance.io',
    '3speak.tv',
    'd.tube',
    'esteem.app',
    'busy.org'
];

/**
 * DOMPurify configuration for safe HTML output
 */
const DOMPURIFY_CONFIG = {
    ALLOWED_TAGS: [
        // Text formatting
        'p', 'br', 'span', 'div', 'blockquote', 'pre', 'code',
        'strong', 'em', 'b', 'i', 'u', 'ins', 'del', 's', 'strike',
        'mark', 'sub', 'sup', 'small',
        // Headings
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        // Lists
        'ul', 'ol', 'li', 'dl', 'dt', 'dd',
        // Tables
        'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'col', 'colgroup',
        // Links and media
        'a', 'img', 'video', 'source', 'audio', 'iframe',
        // Other safe elements
        'hr', 'center', 'details', 'summary'
    ],
    ALLOWED_ATTR: [
        'href', 'src', 'alt', 'title', 'width', 'height',
        // `role` must stay for hivemoji (a span with role="img" plus an
        // aria-label; a generic with aria-label fails aria-prohibited-attr).
        // DOMPurify drops `role` unless listed; the attribute hook below
        // only lets role="img" through.
        'class', 'id', 'style', 'target', 'rel', 'role',
        'controls', 'muted', 'preload', 'loading', 'loop',
        'type', 'allowfullscreen', 'frameborder', 'allow', 'scrolling',
        'colspan', 'rowspan', 'align', 'valign',
        'start', 'reversed',
        'data-dnt', 'data-theme', 'allowtransparency'
    ],
    ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|ipfs):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    FORBID_TAGS: ['script', 'form', 'input', 'button', 'textarea', 'select', 'dialog', 'object', 'embed', 'applet', 'base', 'link', 'meta'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onmouseout', 'onmousemove', 'onmouseenter', 'onmouseleave', 'onfocus', 'onblur', 'onchange', 'onsubmit', 'onkeydown', 'onkeyup', 'onkeypress'],
    KEEP_CONTENT: true,
    RETURN_TRUSTED_TYPE: false
};

/**
 * DOMPurify allows the `style` attribute (needed for embeds and hivemoji sizing)
 * but does not itself validate CSS property values. Without this hook, a post
 * body containing raw HTML like:
 *   <div style="position:fixed;top:0;left:0;width:100%;height:100%;z-index:99999">
 * renders a full-viewport overlay with no <script> and no event handler involved,
 * which is enough to build a convincing phishing takeover (e.g. a fake "vote this
 * witness on HiveSigner" dialog). Strip `position` and `z-index` from every style
 * attribute so no element can escape its normal place in page flow.
 */
DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
    // Post HTML may not claim widget/landmark roles (role="button",
    // role="dialog"...) to assistive tech; only the image role is kept.
    if (data.attrName === 'role' && data.attrValue.trim().toLowerCase() !== 'img') {
        data.keepAttr = false;
        return;
    }
    if (data.attrName === 'style' && data.attrValue) {
        data.attrValue = data.attrValue
            .split(';')
            .filter((decl) => !/^\s*(position|z-index)\s*:/i.test(decl))
            .join(';');
    }
});

/**
 * Bare image URLs and some upstream transforms emit `<img src="...">` with no
 * alt. WCAG / axe require the attribute (empty string is fine for decorative).
 * Ensure every sanitized img keeps whatever alt was present, or gets alt="".
 */
DOMPurify.addHook('uponSanitizeElement', (node) => {
    if (node.nodeName && node.nodeName.toLowerCase() === 'img') {
        const el = node as Element;
        if (!el.hasAttribute('alt')) {
            el.setAttribute('alt', '');
        }
    }
});

/**
 * ALLOWED_URI_REGEXP above only checks URL *scheme* (http/https/etc), never
 * *host* — so <img src="http://192.168.1.1/..."> from a post body sails
 * straight through. Every visitor's own browser then fires an automatic
 * request at that address: a mixed-content warning (http on this https
 * site) at best, an unsolicited probe of whatever's on that visitor's own
 * LAN at worst. Strip `src` on auto-loading elements (img/video/source/
 * audio/iframe) whose host is a private/loopback/link-local address or an
 * mDNS `.local` name. Links (<a href>) are left alone — navigating there
 * takes a click, it isn't an automatic fetch.
 */
const AUTO_LOAD_SRC_TAGS = new Set(['img', 'video', 'source', 'audio', 'iframe']);
const PRIVATE_HOSTNAME_PATTERNS = [
    /^localhost$/i,
    /\.local$/i,
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /^169\.254\./,
    /^0\.0\.0\.0$/,
    /^\[?::1]?$/,
    /^\[?f[cd][0-9a-f]{2}:/i,
    /^\[?fe80:/i,
];

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName !== 'src' || !data.attrValue) return;
    if (!AUTO_LOAD_SRC_TAGS.has(node.nodeName.toLowerCase())) return;
    try {
        const { hostname } = new URL(data.attrValue, 'https://placeholder.invalid');
        if (PRIVATE_HOSTNAME_PATTERNS.some((re) => re.test(hostname))) {
            data.keepAttr = false;
        }
    } catch {
        // Unparseable src — leave it to ALLOWED_URI_REGEXP.
    }
});

/**
 * No embed should autoplay — a visitor should always have to press play
 * themselves. The `autoplay` HTML attribute is blocked by leaving it out of
 * ALLOWED_ATTR above, but that doesn't cover providers that trigger
 * autoplay through their own iframe `src` query string instead (SoundCloud's
 * `auto_play=true`, YouTube/Vimeo's `autoplay=1`, Twitch's `autostart`,
 * etc). This only ever comes from an author pasting a provider's raw embed
 * HTML directly into their post — nothing in this renderer generates such a
 * param itself — so strip any of these params before the src reaches the
 * page. `allow="autoplay"` (a permissions-policy grant, not a directive) is
 * left alone; without a triggering attribute or query param it does nothing.
 */
const AUTOPLAY_SRC_TAGS = new Set(['iframe', 'audio', 'video', 'source']);
const AUTOPLAY_QUERY_PARAMS = ['autoplay', 'auto_play', 'autostart', 'auto-play', 'auto-start'];

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName !== 'src' || !data.attrValue) return;
    if (!AUTOPLAY_SRC_TAGS.has(node.nodeName.toLowerCase())) return;
    if (!/^https?:\/\//i.test(data.attrValue)) return;
    try {
        const url = new URL(data.attrValue);
        let changed = false;
        for (const param of AUTOPLAY_QUERY_PARAMS) {
            if (url.searchParams.has(param)) {
                url.searchParams.delete(param);
                changed = true;
            }
        }
        if (changed) data.attrValue = url.toString();
    } catch {
        // Unparseable src — leave it to ALLOWED_URI_REGEXP.
    }
});

/**
 * Fix malformed center tags from DefaultRenderer
 * DefaultRenderer sometimes produces: <p><center>...content...<hr />...more content...</center></p>
 */
function fixMalformedCenterTags(content: string): string {
    return content.replace(
        /<p><center>([\s\S]*?)<hr \/>([\s\S]*?)<\/center><\/p>/gi,
        (match, beforeHr, afterHr) => {
            return `<center>${beforeHr.trim()}</center><hr />${afterHr.trim()}`;
        }
    );
}

/** Bare 3speak.tv audio/playlist links (href) — anything canonicalSpeakAudioUrl may accept. */
const SPEAK_AUDIO_SHARE_HREF = String.raw`https?:\/\/(?:www\.)?3speak\.tv\/(?:audio\/?\?|playlist\/)`;

/**
 * Rewrite bare 3speak.tv audio/playlist share links to audio.3speak.tv player URLs,
 * so the audio handlers below embed them. A labeled link (`[my episode](url)`)
 * stays a plain link, like a labeled 3Speak video link.
 */
function canonicalizeSpeakAudioLinks(content: string): string {
    content = content.replace(
        new RegExp(`<a[^>]*href="(${SPEAK_AUDIO_SHARE_HREF}[^"]+)"[^>]*>(.*?)<\\/a>`, 'gi'),
        (match, href: string, inner: string) => {
            const cleanHref = href.replace(/&amp;/gi, '&');
            const text = inner.replace(/<[^>]*>/g, '').replace(/&amp;/gi, '&').trim();
            if (text && text !== cleanHref) return match;
            const canon = canonicalSpeakAudioUrl(cleanHref);
            return canon ? `<a href="${canon}">${canon}</a>` : match;
        }
    );
    return content.replace(
        new RegExp(`<p>\\s*(${SPEAK_AUDIO_SHARE_HREF}[^<\\s]+)\\s*<\\/p>`, 'gi'),
        (match, url: string) => {
            const canon = canonicalSpeakAudioUrl(url);
            return canon ? `<p>${canon}</p>` : match;
        }
    );
}

/**
 * Transform 3Speak URLs to embedded iframes
 * Handles both legacy (3speak.tv) and current (play.3speak.tv) URLs
 * Deduplicates multiple instances of the same video
 */
function transform3SpeakContent(content: string): string {
    const embeddedVideos = new Set<string>();
    const embeddedAudios = new Set<string>();

    // Fix malformed center tags first
    content = fixMalformedCenterTags(content);

    // Permissions required by the 3Speak player; Brave enforces these strictly without explicit allow=.
    const SPEAK_VIDEO_ALLOW = 'allow="autoplay; encrypted-media; fullscreen; picture-in-picture"';

    // Normalize raw <iframe> tags pointing at 3Speak (old post format, or passed through
    // with skipSanitization:true). Convert them to the video-container wrapper that
    // PostDetails.tsx extracts into ThreeSpeakVideoPlayer components.
    content = content.replace(
        /<iframe[^>]*\bsrc="(https?:\/\/(?:play\.)?3speak\.tv\/(?:watch|embed)\?v=([^"&]+)[^"]*)"[^>]*>(?:\s*<\/iframe>)?/gi,
        (_match, _fullUrl, videoId) => {
            let decoded: string;
            try { decoded = decodeURIComponent(videoId); } catch { decoded = videoId; }
            if (embeddedVideos.has(decoded)) return '';
            embeddedVideos.add(decoded);
            const embedUrl = `https://play.3speak.tv/watch?v=${decoded}&mode=iframe&captions=0&layout=desktop`;
            return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
        }
    );

    // An <a> tag matched below is only a candidate for auto-embedding when its
    // visible text IS the URL — i.e. the markdown source was a bare link the
    // parser auto-linked, not `[some label](url)`. A deliberately labeled
    // link (e.g. "▶ Watch on 3speak.tv", used as a fallback right next to a
    // separate bare embed URL — a common, even self-referential, pattern) is
    // the author choosing to keep it as a plain clickable link; forcing it
    // into a second video-container overrides that choice, and if it's the
    // *first* such link the dedup logic sees, it wins the slot and shadows
    // the real embed, leaving the intended bare URL as stray link text
    // instead of the video the author actually meant to show inline.
    const isAutoLinkedUrl = (fullUrl: string, innerHtml: string): boolean => {
        const textOnly = innerHtml.replace(/<[^>]*>/g, '').trim();
        const clean = fullUrl.replace(/&amp;/gi, '&').trim();
        return textOnly === clean || textOnly === fullUrl.trim();
    };

    // Handle 3speak.tv site share links (without play. subdomain): watch and
    // shorts (`3speak.tv/shorts?v=owner/permlink`), with or without www.
    content = content.replace(
        /<a[^>]*href="(https?:\/\/(?:www\.)?3speak\.tv\/(?:watch|shorts)\?v=([^"&]+)[^"]*)"[^>]*>(.*?)<\/a>/g,
        (match, fullUrl, videoId, innerHtml) => {
            if (!isAutoLinkedUrl(fullUrl, innerHtml)) return match;
            if (embeddedVideos.has(videoId)) return match;
            embeddedVideos.add(videoId);
            const embedUrl = `https://play.3speak.tv/watch?v=${videoId}&mode=iframe&captions=0&layout=desktop`;
            return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
        }
    );

    // Handle 3Speak watch URLs (with play. subdomain)
    content = content.replace(
        /<a[^>]*href="(https?:\/\/play\.3speak\.tv\/watch\?v=([^"&]+)[^"]*)"[^>]*>(.*?)<\/a>/g,
        (match, fullUrl, videoId, innerHtml) => {
            if (!isAutoLinkedUrl(fullUrl, innerHtml)) return match;
            if (embeddedVideos.has(videoId)) return match;
            embeddedVideos.add(videoId);
            const embedUrl = `https://play.3speak.tv/watch?v=${videoId}&mode=iframe&captions=0&layout=desktop`;
            return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
        }
    );

    // Handle 3Speak embed URLs
    content = content.replace(
        /<a[^>]*href="(https?:\/\/play\.3speak\.tv\/embed\?v=([^"&]+)[^"]*)"[^>]*>(.*?)<\/a>/g,
        (match, fullUrl, videoId, innerHtml) => {
            if (!isAutoLinkedUrl(fullUrl, innerHtml)) return match;
            if (embeddedVideos.has(videoId)) return match;
            embeddedVideos.add(videoId);
            const embedUrl = `https://play.3speak.tv/embed?v=${videoId}&mode=iframe&captions=0&layout=desktop`;
            return `<div class="video-container"><iframe src="${embedUrl}" ${SPEAK_VIDEO_ALLOW} allowfullscreen></iframe></div>`;
        }
    );

    // 3speak.tv/audio?play= and 3speak.tv/playlist/ share links → audio.3speak.tv play URLs
    content = canonicalizeSpeakAudioLinks(content);

    // Handle 3Speak audio URLs (any param format: ?a=, ?cid=, ?list=, etc.)
    content = content.replace(
        /<a[^>]*href="(https?:\/\/audio\.3speak\.tv\/play\?[^"]+)"[^>]*>.*?<\/a>/g,
        (match, fullUrl: string) => {
            let dedupeKey: string;
            try {
                const u = new URL(fullUrl.replace(/&amp;/gi, '&').replace(/^http:/i, 'https:'));
                dedupeKey = u.searchParams.get('a') || u.searchParams.get('cid') || u.toString();
            } catch {
                dedupeKey = fullUrl;
            }
            if (embeddedAudios.has(dedupeKey)) return match;
            embeddedAudios.add(dedupeKey);
            let embedUrl: string;
            try {
                const u = new URL(fullUrl.replace(/&amp;/gi, '&').replace(/^http:/i, 'https:'));
                u.searchParams.set('mode', 'compact');
                u.searchParams.set('iframe', '1');
                embedUrl = u.toString();
            } catch {
                embedUrl = fullUrl;
            }
            return `<div class="audio-container"><iframe src="${embedUrl}" loading="lazy" allow="autoplay; encrypted-media" allowtransparency="true"></iframe></div>`;
        }
    );

    // Bare play URL on its own line (no markdown link) — DefaultRenderer often leaves this as <p>URL</p>
    content = content.replace(
        /<p>\s*(https?:\/\/audio\.3speak\.tv\/play\?[^<\s]+)\s*<\/p>/gi,
        (match, url: string) => {
            let dedupeKey: string;
            try {
                const u = new URL(url.replace(/^http:/i, "https:"));
                dedupeKey = u.searchParams.get("a") || u.searchParams.get("cid") || u.toString();
            } catch {
                return match;
            }
            if (!dedupeKey || embeddedAudios.has(dedupeKey)) return match;
            embeddedAudios.add(dedupeKey);
            let embedUrl: string;
            try {
                const u = new URL(url.replace(/^http:/i, "https:"));
                u.searchParams.set("mode", "compact");
                u.searchParams.set("iframe", "1");
                embedUrl = u.toString();
            } catch {
                embedUrl = url;
            }
            return `<div class="audio-container"><iframe src="${embedUrl}" loading="lazy" allow="autoplay; encrypted-media" allowtransparency="true"></iframe></div>`;
        }
    );

    return content;
}

/**
 * Transform Twitter/X URLs to embedded tweets
 * Handles both twitter.com and x.com domains
 * Uses iframe embed for security (no external scripts)
 */
function transformTwitterContent(content: string): string {
    const embeddedTweets = new Set<string>();

    // Match Twitter/X URLs in anchor tags: twitter.com/user/status/ID or x.com/user/status/ID
    const twitterRegex = /<a[^>]*href="(https?:\/\/(?:twitter\.com|x\.com)\/([^/]+)\/status\/(\d+)[^"]*)"[^>]*>.*?<\/a>/gi;
    
    content = content.replace(twitterRegex, (match, fullUrl, username, tweetId) => {
        if (embeddedTweets.has(tweetId)) return match;
        embeddedTweets.add(tweetId);
        
        // Use syndication iframe embed (no script required)
        return `<div class="twitter-embed-container" style="max-width: 550px;">
            <iframe 
                src="https://platform.twitter.com/embed/Tweet.html?id=${tweetId}&dnt=true" 
                width="550" 
                height="250" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy"
                style="border: 1px solid #ccc; border-radius: 12px;">
            </iframe>
        </div>`;
    });

    // Also handle plain URLs (not in anchor tags) - commonly pasted directly
    const plainTwitterRegex = /(?<![">])(https?:\/\/(?:twitter\.com|x\.com)\/([^/\s]+)\/status\/(\d+))(?![^<]*<\/a>)/gi;
    
    content = content.replace(plainTwitterRegex, (match, fullUrl, username, tweetId) => {
        if (embeddedTweets.has(tweetId)) return match;
        embeddedTweets.add(tweetId);
        
        return `<div class="twitter-embed-container" style="max-width: 550px;">
            <iframe 
                src="https://platform.twitter.com/embed/Tweet.html?id=${tweetId}&dnt=true" 
                width="550" 
                height="250" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy"
                style="border: 1px solid #ccc; border-radius: 12px;">
            </iframe>
        </div>`;
    });

    return content;
}

/**
 * Transform Instagram URLs to embedded posts
 * Handles posts, reels, and stories
 */
function transformInstagramContent(content: string): string {
    const embeddedPosts = new Set<string>();

    // Match Instagram URLs in anchor tags: instagram.com/p/CODE/ or instagram.com/reel/CODE/
    const instagramRegex = /<a[^>]*href="(https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/([a-zA-Z0-9_-]+)[^"]*)"[^>]*>.*?<\/a>/gi;
    
    content = content.replace(instagramRegex, (match, fullUrl, postCode) => {
        if (embeddedPosts.has(postCode)) return match;
        embeddedPosts.add(postCode);
        
        // Use Instagram's embed iframe
        return `<div class="instagram-embed-container">
            <iframe 
                src="https://www.instagram.com/p/${postCode}/embed" 
                width="400" 
                height="480" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy">
            </iframe>
        </div>`;
    });

    // Also handle plain URLs (not in anchor tags)
    const plainInstagramRegex = /(?<![">])(https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel|tv)\/([a-zA-Z0-9_-]+)[^\s<]*)(?![^<]*<\/a>)/gi;
    
    content = content.replace(plainInstagramRegex, (match, fullUrl, postCode) => {
        if (embeddedPosts.has(postCode)) return match;
        embeddedPosts.add(postCode);
        
        return `<div class="instagram-embed-container">
            <iframe 
                src="https://www.instagram.com/p/${postCode}/embed" 
                width="400" 
                height="480" 
                frameborder="0" 
                scrolling="no" 
                allowtransparency="true"
                loading="lazy">
            </iframe>
        </div>`;
    });

    return content;
}

/**
 * Transform IPFS iframes to native video elements with fallback sources.
 *
 * Matches ANY gateway domain — not just a hardcoded list (ipfs.3speak.tv,
 * skatehive, cloudflare-ipfs, ipfs.io, gateway.pinata.cloud) — and tolerates
 * arbitrary iframe attribute order/quoting. The previous version required an
 * exact `...allowfullscreen></iframe>` suffix on one of those four specific
 * domains; markup that didn't match exactly (e.g. a different Pinata
 * subdomain, or no allowfullscreen attribute) passed straight through
 * DOMPurify as a raw iframe pointing directly at a binary file. Browsers can
 * auto-trigger a file download for that kind of cross-origin iframe
 * navigation with zero user interaction, which is exactly what happened.
 */
function transformIPFSContent(
    content: string,
    ipfsGateway: string,
    fallbackGateways: string[]
): string {
    const genericIframeRegex = /<iframe[^>]*\ssrc="https?:\/\/[^"]+\/ipfs\/([a-zA-Z0-9\-_.?=&]+)"[^>]*>[\s\S]*?<\/iframe>/gi;

    return content.replace(genericIframeRegex, (_match, videoID) => {
        // Create video element with multiple source fallbacks — always route
        // playback through our own known-good gateways regardless of which
        // one the original post happened to reference.
        const sources = [ipfsGateway, ...fallbackGateways]
            .map(gw => `<source src="${gw}/ipfs/${videoID}" type="video/mp4">`)
            .join('\n                    ');

        return `<video controls muted preload="none" loading="lazy">
                    ${sources}
                </video>`;
    });
}

/**
 * Add safety attributes to IPFS links to prevent unwanted downloads.
 *
 * Only `target`/`rel` actually survive — the final DOMPurify pass below
 * forbids `onclick` (see FORBID_ATTR), so injecting an onclick handler here
 * would be silently stripped and do nothing. Opening in a new tab doesn't
 * suppress the browser's download prompt for a Content-Disposition:
 * attachment response, but it does keep the user from losing their place in
 * the current page when that happens.
 */
function preventIPFSDownloads(content: string): string {
    return content.replace(
        /<a href="(https?:\/\/[^"]*(?:ipfs|bafy|Qm)[^"]*)"([^>]*)>/gi,
        '<a href="$1" target="_blank" rel="noopener noreferrer"$2>'
    );
}

function normalizeHivemojiOwner(owner?: string | null): string | null {
    if (!owner) return null;
    const normalized = String(owner).replace(/^@/, '').trim();
    return normalized.length > 0 ? normalized : null;
}

function buildHivemojiUrl(baseUrl: string, owner: string, name: string): string {
    return `${baseUrl}/@${encodeURIComponent(owner)}/@${encodeURIComponent(name)}`;
}

function createHivemojiFallbackElement(
    doc: Document,
    altText: string
): HTMLSpanElement {
    const span = doc.createElement('span');
    span.className = 'hivemoji hivemoji--fallback';
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', altText);
    const text = doc.createElement('span');
    text.className = 'hivemoji__text';
    text.textContent = altText;
    text.style.display = 'inline';
    span.style.display = 'inline-flex';
    span.style.alignItems = 'center';
    span.style.verticalAlign = 'middle';
    span.style.margin = '0 0.05em';
    span.append(text);
    return span;
}

function createHivemojiElement(
    doc: Document,
    baseUrl: string,
    owner: string,
    name: string,
    altText: string
): HTMLSpanElement {
    const src = buildHivemojiUrl(baseUrl, owner, name);

    // Known misses are omitted only after hydration. Using the cache during
    // the first client render disagrees with the server HTML (#409).
    if (missReplacementEnabled() && hasHivemojiMiss(src)) {
        return createHivemojiFallbackElement(doc, altText);
    }

    const span = doc.createElement('span');
    span.className = 'hivemoji';
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', altText);
    const text = doc.createElement('span');
    text.className = 'hivemoji__text';
    text.textContent = altText;
    text.style.display = 'none';

    const img = doc.createElement('img');
    img.className = 'hivemoji__img';
    img.setAttribute('src', src);
    img.setAttribute('alt', '');
    img.setAttribute('aria-hidden', 'true');
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    img.style.display = 'inline-block';
    img.style.width = '1em';
    img.style.height = '1em';
    img.style.maxWidth = 'none';
    img.style.maxHeight = 'none';
    img.style.margin = '0';
    img.style.objectFit = 'contain';
    img.style.verticalAlign = 'middle';
    span.style.display = 'inline-flex';
    span.style.alignItems = 'center';
    span.style.verticalAlign = 'middle';
    span.style.margin = '0 0.05em';
    span.append(text, img);
    return span;
}

function transformHivemojiContent(
    content: string,
    options: { baseUrl: string; defaultOwner?: string | null }
): string {
    if (!content || !content.includes(':')) {
        return DOMPurify.sanitize(content, DOMPURIFY_CONFIG);
    }
    HIVEMOJI_REGEX.lastIndex = 0;
    if (!HIVEMOJI_REGEX.test(content)) {
        HIVEMOJI_REGEX.lastIndex = 0;
        return DOMPurify.sanitize(content, DOMPURIFY_CONFIG);
    }
    HIVEMOJI_REGEX.lastIndex = 0;

    const fragment = DOMPurify.sanitize(content, {
        ...DOMPURIFY_CONFIG,
        RETURN_DOM_FRAGMENT: true
    }) as DocumentFragment;
    const doc = fragment.ownerDocument;
    const root = fragment;

    if (!doc) {
        return DOMPurify.sanitize(content, DOMPURIFY_CONFIG);
    }

    const showText = doc.defaultView?.NodeFilter?.SHOW_TEXT ?? 4;
    const walker = doc.createTreeWalker(root, showText);
    const nodes: Text[] = [];

    while (walker.nextNode()) {
        nodes.push(walker.currentNode as Text);
    }

    const defaultOwner = normalizeHivemojiOwner(options.defaultOwner);

    for (const node of nodes) {
        const text = node.nodeValue;
        if (!text || !text.includes(':')) continue;

        const parent = node.parentElement;
        if (!parent) continue;
        if (HIVEMOJI_SKIP_TAGS.has(parent.tagName.toLowerCase())) continue;

        let changed = false;
        let lastIndex = 0;
        HIVEMOJI_REGEX.lastIndex = 0;
        const frag = doc.createDocumentFragment();

        for (const match of text.matchAll(HIVEMOJI_REGEX)) {
            const [full, ownerPart, name] = match;
            const ownerCandidate = ownerPart ? ownerPart.slice(0, -1) : defaultOwner;
            const owner = normalizeHivemojiOwner(ownerCandidate);
            if (!owner) continue;
            // Bare :username: on a post by that author (or explicit :user/user:)
            // would request /@user/@user and 404 — leave the token as plain text.
            if (owner.toLowerCase() === String(name).toLowerCase()) continue;

            const index = match.index ?? 0;
            const before = text.slice(lastIndex, index);
            if (before) {
                frag.append(doc.createTextNode(before));
            }

            frag.append(createHivemojiElement(doc, options.baseUrl, owner, name, full));
            lastIndex = index + full.length;
            changed = true;
        }

        if (!changed) continue;

        const tail = text.slice(lastIndex);
        if (tail) {
            frag.append(doc.createTextNode(tail));
        }

        node.replaceWith(frag);
    }

    const container = doc.createElement('div');
    container.appendChild(fragment);
    return container.innerHTML;
}

/**
 * Convert Hive frontend URLs to internal app links
 */
function convertHiveUrlsToInternal(
    content: string, 
    hiveFrontends: string[], 
    internalPrefix: string
): string {
    const frontendsPattern = hiveFrontends.map(domain => domain.replace('.', '\\.')).join('|');
    
    const hiveUrlRegex = new RegExp(
        `<a href="https?:\\/\\/(?:www\\.)?(${frontendsPattern})\\/((?:[^/]+\\/)?@([a-z0-9.-]+)\\/([a-z0-9-]+))"([^>]*)>`,
        'gi'
    );
    
    return content.replace(hiveUrlRegex, (match, frontend, fullPath, author, permlink, attributes) => {
        const internalUrl = `${internalPrefix}/@${author}/${permlink}`;
        return `<a href="${internalUrl}"${attributes}>`;
    });
}

/**
 * Create a Hive markdown renderer with the given options
 * 
 * @param options - Configuration options for the renderer
 * @returns A function that renders markdown to HTML
 * 
 * @example
 * ```typescript
 * import { createHiveRenderer } from '@snapie/renderer';
 * 
 * const render = createHiveRenderer({
 *   ipfsGateway: 'https://ipfs.3speak.tv',
 *   additionalHiveFrontends: ['myapp.io']
 * });
 * 
 * const html = render(markdownContent);
 * ```
 */
export function createHiveRenderer(options: HiveRendererOptions = {}) {
    const {
        baseUrl = "https://hive.blog/",
        ipfsGateway = DEFAULT_IPFS_GATEWAY,
        ipfsFallbackGateways = DEFAULT_IPFS_FALLBACKS,
        usertagUrlFn = (account: string) => "/@" + account,
        hashtagUrlFn = (hashtag: string) => "/trending/" + hashtag,
        additionalHiveFrontends = [],
        convertHiveUrls = true,
        internalUrlPrefix = "",
        assetsWidth = 540,
        assetsHeight = 380,
        imageProxyFn,
        enableHivemoji = false,
        hivemojiBaseUrl = DEFAULT_HIVEMOJI_BASE_URL,
        hivemojiDefaultOwner,
    } = options;

    const hiveFrontends = [...DEFAULT_HIVE_FRONTENDS, ...additionalHiveFrontends];

    const defaultImageProxy = (url: string) => {
        try {
            if (url.includes('ipfs')) {
                const parts = url.split('/ipfs/');
                if (parts[1]) {
                    return `https://ipfs.io/ipfs/${parts[1]}`;
                }
            }
            return url;
        } catch {
            return url;
        }
    };

    const renderer = new DefaultRenderer({
        baseUrl,
        breaks: true,
        // DefaultRenderer has no iframe whitelist option — it blocks all raw iframes.
        // We skip its sanitization and rely on DOMPurify (below) for XSS protection.
        skipSanitization: true,
        allowInsecureScriptTags: false,
        addNofollowToLinks: true,
        doNotShowImages: false,
        assetsWidth,
        assetsHeight,
        imageProxyFn: imageProxyFn || defaultImageProxy,
        usertagUrlFn,
        hashtagUrlFn,
        isLinkSafeFn: () => true,
        addExternalCssClassToMatchingLinksFn: () => true,
        ipfsPrefix: ipfsGateway
    });

    return function renderHiveMarkdown(markdown: string, context: HiveRendererContext = {}): string {
        let html = renderer.render(markdown);
        
        // Transform 3Speak video/audio URLs to iframes
        html = transform3SpeakContent(html);
        
        // Transform IPFS iframes to video tags with fallback sources
        html = transformIPFSContent(html, ipfsGateway, ipfsFallbackGateways);
        
        // Transform Twitter/X URLs to embeds
        html = transformTwitterContent(html);
        
        // Transform Instagram URLs to embeds
        html = transformInstagramContent(html);
        
        // Prevent direct IPFS links from triggering downloads
        html = preventIPFSDownloads(html);
        
        // Convert Hive frontend URLs to internal links
        if (convertHiveUrls) {
            html = convertHiveUrlsToInternal(html, hiveFrontends, internalUrlPrefix);
        }

        if (enableHivemoji) {
            const defaultEmojiOwner = context.defaultEmojiOwner || hivemojiDefaultOwner;
            html = transformHivemojiContent(html, {
                baseUrl: hivemojiBaseUrl,
                defaultOwner: defaultEmojiOwner
            });
        }

        // Sanitize with DOMPurify to prevent XSS attacks
        return DOMPurify.sanitize(html, DOMPURIFY_CONFIG);
    };
}

/**
 * Default renderer instance with standard configuration
 * 
 * @example
 * ```typescript
 * import { renderHiveMarkdown } from '@snapie/renderer';
 * 
 * const html = renderHiveMarkdown(markdownContent);
 * ```
 */
export const renderHiveMarkdown = createHiveRenderer();
