import { IMAGE_PROXY_PATH, POST_DISPLAY_WIDTH, resolveDisplayImageSrc, resolveFeedImageSrc } from './feedImageSrc';

export type MarkdownImage = {
    alt: string;
    url: string;
    start: number;
    end: number;
    fullMatch: string;
};

/**
 * Image destinations may contain balanced parentheses, as in
 * `Screenshot%20(88).jpg`. A match that stops at the first `)` truncates
 * that URL. This walks the destination with a depth counter instead.
 */
export function extractMarkdownImages(source: string): MarkdownImage[] {
    const images: MarkdownImage[] = [];
    const opener = /!\[([^\]]*)\]\(/g;
    let match: RegExpExecArray | null;
    while ((match = opener.exec(source)) !== null) {
        const start = match.index;
        const urlStart = start + match[0].length;
        let depth = 1;
        let i = urlStart;
        for (; i < source.length; i += 1) {
            const ch = source[i];
            if (ch === '\\' && i + 1 < source.length) {
                i += 1;
                continue;
            }
            if (ch === '(') depth += 1;
            else if (ch === ')') {
                depth -= 1;
                if (depth === 0) break;
            }
        }
        if (depth !== 0) {
            opener.lastIndex = urlStart;
            continue;
        }
        const url = stripMarkdownDestinationTitle(source.slice(urlStart, i));
        const end = i + 1;
        images.push({
            alt: match[1],
            url,
            start,
            end,
            fullMatch: source.slice(start, end),
        });
        opener.lastIndex = end;
    }
    return images;
}

function stripMarkdownDestinationTitle(destination: string): string {
    const trimmed = destination.trim();
    const titled = /^(.*?)\s+(["'])[\s\S]*\2\s*$/.exec(trimmed);
    return (titled ? titled[1] : trimmed).trim();
}

export function encodeMarkdownUrlParentheses(url: string): string {
    return url.replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/**
 * Percent-encode parentheses inside markdown image URLs so a later
 * `)`-terminated regex keeps the whole destination. Other text is unchanged.
 */
export function encodeMarkdownImageParentheses(source: string): string {
    const images = extractMarkdownImages(source);
    if (!images.some((img) => img.url.includes('(') || img.url.includes(')'))) return source;
    let out = '';
    let cursor = 0;
    for (const img of images) {
        out += source.slice(cursor, img.start);
        out += `![${img.alt}](${encodeMarkdownUrlParentheses(img.url)})`;
        cursor = img.end;
    }
    out += source.slice(cursor);
    return out;
}

function decodeBasicEntities(value: string): string {
    return value
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;/g, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>');
}

/**
 * `src` was entity-decoded before it was resolved, so encode it again for the
 * attribute. Without this, a file named `a&copy;.jpg` (written `a&amp;copy;.jpg`
 * in the HTML) would reach the browser as `a&copy;.jpg` and load `a©.jpg`.
 */
function escapeAttribute(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Point remote `<img src>` values at the display URL: Hive CDN for files
 * already on images.hive.blog, otherwise `/img/{width}/…`. Same-origin paths
 * and URLs the feed helper refuses are left alone. GIFs stay on the proxy.
 */
export function rewriteHtmlImageSrcs(html: string, width = POST_DISPLAY_WIDTH): string {
    return html.replace(
        /(<img\b[^>]*?\ssrc\s*=\s*)(["'])([\s\S]*?)\2/gi,
        (match, prefix: string, quote: string, rawSrc: string) => {
            const src = decodeBasicEntities(rawSrc);
            // Emoji images are 1em and the miss-handler looks for the
            // original URL inside the proxy query. Do not resize them.
            if (/hivemoji\.hivelytics\.io/i.test(src)) {
                const proxied = resolveFeedImageSrc(src);
                if (!proxied || proxied.src === src) return match;
                return `${prefix}${quote}${escapeAttribute(proxied.src)}${quote}`;
            }
            const resolved = resolveDisplayImageSrc(src, width);
            if (!resolved || resolved.src === src || resolved.src === rawSrc) return match;
            const display = resolved.src.startsWith(`${IMAGE_PROXY_PATH}?`)
                || resolved.src.startsWith('/img/')
                || resolved.src.startsWith('https://images.hive.blog/');
            if (!display) return match;
            return `${prefix}${quote}${escapeAttribute(resolved.src)}${quote}`;
        },
    );
}
