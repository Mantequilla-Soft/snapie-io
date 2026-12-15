/**
 * Turn a feed/snap image URL into something the browser can load.
 *
 * `resolveFeedImageSrc` rewrites remote hosts onto the same-origin proxy
 * (`/api/image-proxy`). Covers and the full-size lightbox still use that:
 * the proxy is the SSRF boundary, and a dead cover must not become Hive's
 * placeholder image.
 *
 * `resolveDisplayImageSrc` is what cards and post bodies use. A photo
 * already on `images.hive.blog` is loaded from that CDN at the slot width,
 * because re-encoding it through `/_next/image` at 1920px took about 5s
 * for a file the CDN returned in under half a second. Every other photo
 * is a `/img/{width}/{token}.{ext}` URL: one resize, and the path ends in
 * an image extension so Cloudflare's default cache can store it. GIFs stay
 * on the proxy so a resize does not drop their animation.
 */
export const IMAGE_PROXY_PATH = '/api/image-proxy';
export const HIVE_IMAGE_HOST = 'images.hive.blog';
/** Widths `/img` and the Hive resizer will generate. Matches `imageResize`. */
export const DISPLAY_IMAGE_WIDTHS = [320, 640, 960, 1280] as const;
export const FEED_DISPLAY_WIDTH = 640;
export const POST_DISPLAY_WIDTH = 960;

const DISPLAY_EXTENSIONS = ['jpg', 'png', 'webp', 'avif'] as const;
type DisplayExtension = (typeof DISPLAY_EXTENSIONS)[number];

export type FeedImageSrc = {
    src: string;
    /** True when localPatterns would reject this path, so next/image must not optimize it. */
    unoptimized: boolean;
};

/**
 * Names and literals the browser must not automatically request, even via
 * our proxy. The server repeats this (and checks DNS) — a client-side miss
 * still fails closed in the route. Kept here so an obvious private URL
 * shows the fallback instead of a doomed image request.
 */
const OBVIOUSLY_BLOCKED_NAME = [
    /^localhost$/i,
    /\.localhost$/i,
    /\.local$/i,
    /\.localdomain$/i,
    /\.internal$/i,
    /\.intranet$/i,
    /\.home\.arpa$/i,
    /\.cluster\.local$/i,
    /\.svc$/i,
    /^metadata\.google\.internal$/i,
    /^metadata\.google\.com$/i,
    /^host\.docker\.internal$/i,
    /^gateway\.docker\.internal$/i,
];

// Applied only when the hostname is an IP literal. A name like
// `10.example.com` must not match `^10\.`.
const OBVIOUSLY_BLOCKED_IP = [
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^0\.0\.0\.0$/,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /^169\.254\./,
    /^\[?::1]?$/,
    /^\[?::$/,
    /^\[?f[cd][0-9a-f]{2}:/i,
    /^\[?fe80:/i,
    /^\[?::ffff:7f/i,
    /^\[?::ffff:a00:/i,
    /^\[?::ffff:a9fe:/i,
    /^\[?::ffff:c0a8:/i,
];

function isObviouslyBlockedHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    const bare = host.replace(/^\[|\]$/g, '');
    const looksLikeIp = bare.includes(':') || /^\d{1,3}(\.\d{1,3}){0,3}$/.test(bare);
    if (looksLikeIp) return OBVIOUSLY_BLOCKED_IP.some((pattern) => pattern.test(host));
    return OBVIOUSLY_BLOCKED_NAME.some((pattern) => pattern.test(host));
}

function pathOnly(pathname: string): string {
    const trimmed = pathname.split('?')[0].replace(/\/+$/, '');
    return (trimmed || '/').toLowerCase();
}

export function resolveFeedImageSrc(rawUrl: string): FeedImageSrc | null {
    const url = rawUrl.trim();
    if (!url || /[\u0000-\u001F\u007F]/.test(url)) return null;

    // Protocol-relative URLs (`//host/...`) are not a same-origin path.
    if (url.startsWith('/') && !url.startsWith('//')) {
        if (pathOnly(url) === '/_next/image') return null;
        // localPatterns allows the proxy's query string, and query-less
        // files. Any other query-bearing local path is served as-is so it
        // still renders, without opening the optimizer to arbitrary routes.
        const unoptimized = pathOnly(url) !== IMAGE_PROXY_PATH && url.includes('?');
        return { src: url, unoptimized };
    }

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isObviouslyBlockedHost(parsed.hostname)) return null;

    const path = pathOnly(parsed.pathname);
    if (path === '/_next/image') return null;
    // Already proxied — don't wrap it again.
    if (path === IMAGE_PROXY_PATH) {
        return { src: `${parsed.pathname}${parsed.search}`, unoptimized: false };
    }

    parsed.hash = '';
    parsed.username = '';
    parsed.password = '';
    return {
        src: `${IMAGE_PROXY_PATH}?url=${encodeURIComponent(parsed.href)}`,
        unoptimized: false,
    };
}

function isDisplayWidth(width: number): width is (typeof DISPLAY_IMAGE_WIDTHS)[number] {
    return (DISPLAY_IMAGE_WIDTHS as readonly number[]).includes(width);
}

/** jpg / png / webp / avif from the path. Anything else is served as jpeg. */
export function displayFileExtension(rawHref: string): DisplayExtension {
    try {
        const path = new URL(rawHref).pathname.toLowerCase();
        if (path.endsWith('.png')) return 'png';
        if (path.endsWith('.webp')) return 'webp';
        if (path.endsWith('.avif')) return 'avif';
    } catch {
        // Not a URL. Fall through to jpeg.
    }
    return 'jpg';
}

function isGifHref(rawHref: string): boolean {
    try {
        return /\.gif$/i.test(new URL(rawHref).pathname);
    } catch {
        return /\.gif$/i.test(rawHref.split('?')[0]);
    }
}

/**
 * Hive CDN URL at `width`, or the original when it is already a small
 * avatar / sized wrapper / GIF. Null when `rawHref` is not that host.
 */
export function hiveDisplayImageUrl(rawHref: string, width: number): string | null {
    let parsed: URL;
    try {
        parsed = new URL(rawHref);
    } catch {
        return null;
    }
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (host !== HIVE_IMAGE_HOST) return null;
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!isDisplayWidth(width)) return null;
    parsed.hash = '';
    parsed.username = '';
    parsed.password = '';
    // `/u/` avatars and an existing `{w}x{h}/` wrapper are already sized.
    // Wrapping those again asks Hive to fetch Hive.
    if (/^\/(?:\d+x\d+|u|p)\//i.test(parsed.pathname) || /\.gif$/i.test(parsed.pathname)) {
        return parsed.href;
    }
    return `https://${HIVE_IMAGE_HOST}/${width}x0/${parsed.href}`;
}

/** Browser-safe base64url. `Buffer` is not available in client components. */
function encodeBase64Url(value: string): string {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(token: string): string | null {
    try {
        const padded = token.replace(/-/g, '+').replace(/_/g, '/');
        const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
        const binary = atob(padded + pad);
        const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
        return new TextDecoder().decode(bytes);
    } catch {
        return null;
    }
}

/** `/img/640/{base64url}.jpg` — the extension is what Cloudflare will cache. */
export function cachedDisplayImagePath(originalHref: string, width: number): string {
    const ext = displayFileExtension(originalHref);
    return `/img/${width}/${encodeBase64Url(originalHref)}.${ext}`;
}

export function parseCachedDisplayImagePath(
    widthRaw: string,
    file: string,
): { original: string; width: number; ext: DisplayExtension } | null {
    if (!/^\d+$/.test(widthRaw)) return null;
    const width = Number(widthRaw);
    if (!isDisplayWidth(width)) return null;
    const match = /^([A-Za-z0-9_-]+)\.(jpg|png|webp|avif)$/.exec(file);
    if (!match) return null;
    const ext = match[2] as DisplayExtension;
    const original = decodeBase64Url(match[1]);
    if (original == null || original.includes('\0')) return null;
    if (!original.startsWith('https://') && !original.startsWith('http://')) return null;
    if (displayFileExtension(original) !== ext) return null;
    return { original, width, ext };
}

/** Decode `/img/640/token.jpg` back to the upstream URL. */
export function originalUrlFromDisplaySrc(src: string): string | null {
    const match = /^\/img\/(\d+)\/([A-Za-z0-9_-]+\.(?:jpg|png|webp|avif))$/.exec(src);
    if (!match) return null;
    return parseCachedDisplayImagePath(match[1], match[2])?.original ?? null;
}

/**
 * Card and post-body src. Hive photos go to the Hive CDN. Other photos go
 * to `/img`. GIFs and same-origin paths keep today's proxy or local src.
 */
export function resolveDisplayImageSrc(rawUrl: string, width = FEED_DISPLAY_WIDTH): FeedImageSrc | null {
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('/img/')) {
        return { src: trimmed, unoptimized: true };
    }
    const hive = hiveDisplayImageUrl(trimmed, width);
    if (hive) return { src: hive, unoptimized: true };

    const proxied = resolveFeedImageSrc(trimmed);
    if (!proxied) return null;
    if (!proxied.src.startsWith(`${IMAGE_PROXY_PATH}?`)) return proxied;

    let original = '';
    try {
        original = new URL(proxied.src, 'https://snapie.invalid').searchParams.get('url') ?? '';
    } catch {
        return proxied;
    }
    if (!original) return proxied;
    if (isGifHref(original)) return { src: proxied.src, unoptimized: true };
    if (!isDisplayWidth(width)) return proxied;
    return { src: cachedDisplayImagePath(original, width), unoptimized: true };
}

const HIVE_WRAPPED_ORIGINAL = /^https:\/\/images\.hive\.blog\/\d+x\d+\/(https:\/\/images\.hive\.blog\/.+)$/i;

/**
 * The original `https://images.hive.blog/...` file inside a `{w}x{h}/`
 * resizer wrapper, or null when `src` is not such a wrapper. Post HTML points
 * Hive photos at the 960px wrapper, but the real size of the photo is the
 * size of the file inside it.
 */
export function unwrapHiveDisplayUrl(src: string): string | null {
    const match = HIVE_WRAPPED_ORIGINAL.exec(src.trim());
    if (!match) return null;
    if (/^https:\/\/images\.hive\.blog\/(?:u|p)\//i.test(match[1]) || /\.gif(?:$|\?)/i.test(match[1])) return null;
    return match[1];
}

/** Srcset entries for a Hive display URL, up to the intrinsic width. */
export function hiveDisplaySrcSet(src: string, intrinsicWidth: number): string | null {
    let url: URL;
    try {
        url = new URL(src);
    } catch {
        return null;
    }
    if (url.hostname.toLowerCase() !== HIVE_IMAGE_HOST) return null;
    if (/^\/(?:u|p)\//i.test(url.pathname) || /\.gif$/i.test(url.pathname)) return null;
    const wrapped = url.pathname.match(/^\/\d+x\d+\/(https:\/\/images\.hive\.blog\/.*)$/);
    // `pathname` has no query. Put the wrapped file's query back, so the
    // candidates name the same file as the display `src` (`?version=2`).
    const file = wrapped ? `${wrapped[1]}${url.search}` : (/^\/\d+x\d+\//.test(url.pathname) ? null : url.href);
    if (!file) return null;
    const widths = DISPLAY_IMAGE_WIDTHS.filter((candidate) => candidate <= intrinsicWidth);
    if (widths.length === 0) return null;
    return widths.map((candidate) => `https://${HIVE_IMAGE_HOST}/${candidate}x0/${file} ${candidate}w`).join(', ');
}

/** Srcset entries for an `/img` URL, up to the intrinsic width. */
export function cachedDisplaySrcSet(src: string, intrinsicWidth: number): string | null {
    const original = originalUrlFromDisplaySrc(src);
    if (!original) return null;
    const widths = DISPLAY_IMAGE_WIDTHS.filter((candidate) => candidate <= intrinsicWidth);
    if (widths.length === 0) return null;
    return widths.map((candidate) => `${cachedDisplayImagePath(original, candidate)} ${candidate}w`).join(', ');
}
