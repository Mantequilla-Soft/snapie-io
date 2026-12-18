import { extractYouTubeId } from '@/lib/utils/snapUtils';
import { splitSpoilers } from '@/lib/utils/spoilers';

export type BodySegment =
    | { type: 'html'; html: string }
    | { type: 'audio'; url: string }
    | { type: 'speak-video'; author: string; permlink: string }
    | { type: 'youtube'; videoId: string }
    | { type: 'twitter'; tweetId: string }
    | { type: 'spoiler'; title: string; segments: BodySegment[] };

/**
 * A post body as sanitized HTML plus the embeds that render as components.
 * Spoilers are split off first and hold their own segments, so an embed
 * inside one stays inside it. `render` must return sanitized HTML.
 */
export function bodyToSegments(markdown: string, render: (markdown: string) => string): BodySegment[] {
    const pieces = splitSpoilers(markdown);
    if (pieces.length === 1) return htmlToSegments(render(markdown));
    return pieces.flatMap((piece): BodySegment[] => {
        const segments = piece.markdown.trim()
            ? piece.title === null ? htmlToSegments(render(piece.markdown)) : bodyToSegments(piece.markdown, render)
            : [];
        return piece.title === null ? segments : [{ type: 'spoiler', title: piece.title, segments }];
    });
}

function htmlToSegments(source: string): BodySegment[] {
    let html = source;

    // Fallback: convert audio.3speak.tv anchor tags the renderer missed.
    // Only convert when the inner text IS the raw URL (auto-linked plain URL),
    // not when it's a markdown link like [Play on 3Speak](url) — those stay as links.
    html = html.replace(
        /<a[^>]*href="(https?:\/\/audio\.3speak\.tv\/play\?[^"]+)"[^>]*>(.*?)<\/a>/gi,
        (_m, url: string, innerText: string) => {
            const clean = url.replace(/&amp;/gi, '&').replace(/&#38;/gi, '&').trim();
            const textOnly = innerText.replace(/<[^>]*>/g, '').trim();
            // Keep as link if the inner text differs from the URL (it's a labelled link)
            if (textOnly && textOnly !== clean && textOnly !== url.trim()) return _m;
            try {
                const u = new URL(clean.replace(/^http:/i, 'https:'));
                u.searchParams.set('mode', 'compact');
                u.searchParams.set('iframe', '1');
                return `<div class="audio-container"><iframe src="${u.toString()}"></iframe></div>`;
            } catch { return _m; }
        }
    );

    // Extract 3Speak video-container iframes and replace with placeholders so
    // they render as native <video> elements instead of sandboxed iframes.
    const speakVideoMap = new Map<string, { author: string; permlink: string }>();
    let speakIdx = 0;
    html = html.replace(
        /<div class="video-container">\s*<iframe[^>]*src="https?:\/\/play\.3speak\.tv\/[^"]*[?&]v=([^&"]+)[^"]*"[^>]*>\s*<\/iframe>\s*<\/div>/gi,
        (_match, vParam: string) => {
            let decoded: string;
            try { decoded = decodeURIComponent(vParam); } catch { decoded = vParam; }
            const slash = decoded.indexOf('/');
            if (slash < 1) return _match;
            const videoAuthor = decoded.slice(0, slash);
            const videoPermlink = decoded.slice(slash + 1);
            if (!videoAuthor || !videoPermlink) return _match;
            const key = `__SPEAKVIDEO_${speakIdx++}__`;
            speakVideoMap.set(key, { author: videoAuthor, permlink: videoPermlink });
            return key;
        }
    );

    // Extract YouTube wrappers so we can provide an explicit fallback link in-app
    // when privacy-focused browsers block iframe playback.
    const youtubeMap = new Map<string, string>();
    let youtubeIdx = 0;
    html = html.replace(
        /<div class="videoWrapper">\s*<iframe[^>]*src="https?:\/\/(?:www\.)?(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)([^"?&/]+)[^"]*"[^>]*>\s*<\/iframe>\s*<\/div>/gi,
        (_match, embeddedId: string) => {
            const id =
                extractYouTubeId(`https://www.youtube.com/embed/${embeddedId}`) ??
                (/^[a-zA-Z0-9_-]{11}$/.test(embeddedId) ? embeddedId : null);
            if (!id) return _match;
            const key = `__YOUTUBE_${youtubeIdx++}__`;
            youtubeMap.set(key, id);
            return key;
        }
    );

    // Fallback: promote un-embedded YouTube links (including /live/) into placeholders
    // so users still see the video block + fallback affordance.
    // Only when the anchor text IS the raw URL (auto-linked), not labelled markdown links.
    html = html.replace(
        /<a[^>]*href="(https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/[^"]+)"[^>]*>(.*?)<\/a>/gi,
        (match, rawUrl: string, innerText: string) => {
            const clean = rawUrl.replace(/&amp;/gi, '&').replace(/&#38;/gi, '&').trim();
            const textOnly = innerText.replace(/<[^>]*>/g, '').trim();
            if (textOnly && textOnly !== clean && textOnly !== rawUrl.trim()) return match;
            const id = extractYouTubeId(clean);
            if (!id) return match;
            const key = `__YOUTUBE_${youtubeIdx++}__`;
            youtubeMap.set(key, id);
            return key;
        }
    );

    // Extract Twitter embed containers and replace with placeholders so they
    // render as stable <TwitterEmbed> components instead of dangerouslySetInnerHTML.
    const twitterMap = new Map<string, string>();
    let twitterIdx = 0;
    html = html.replace(
        /<div\s+class="twitter-embed-container"[^>]*>[\s\S]*?<\/div>/gi,
        (match) => {
            const idMatch = match.match(/platform\.twitter\.com\/embed\/Tweet\.html\?id=(\d+)/i);
            if (!idMatch) return match;
            const key = `__TWITTER_${twitterIdx++}__`;
            twitterMap.set(key, idMatch[1]);
            return key;
        }
    );

    // Split at audio-container boundaries so each audio becomes a SnapieSpeakAudio component
    const rawSegments: BodySegment[] = [];
    const audioRegex = /<div class="audio-container">[\s\S]*?<\/div>/gi;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = audioRegex.exec(html)) !== null) {
        if (match.index > lastIndex) {
            rawSegments.push({ type: 'html', html: html.slice(lastIndex, match.index) });
        }
        const srcMatch = match[0].match(/src="(https?:\/\/audio\.3speak\.tv[^"]+)"/i);
        if (srcMatch) {
            rawSegments.push({ type: 'audio', url: srcMatch[1] });
        }
        lastIndex = match.index + match[0].length;
    }

    if (lastIndex < html.length) {
        rawSegments.push({ type: 'html', html: html.slice(lastIndex) });
    }

    const base = rawSegments.length > 0 ? rawSegments : [{ type: 'html' as const, html }];

    // Fast path: no extracted embeds
    if (speakVideoMap.size === 0 && twitterMap.size === 0 && youtubeMap.size === 0) return base;

    // Expand speak-video and twitter placeholders within html segments
    const placeholderRe = /(__SPEAKVIDEO_\d+__|__TWITTER_\d+__|__YOUTUBE_\d+__)/g;
    const expanded: BodySegment[] = [];
    for (const seg of base) {
        if (seg.type !== 'html') { expanded.push(seg); continue; }
        const parts = seg.html.split(placeholderRe);
        for (const part of parts) {
            const video = speakVideoMap.get(part);
            if (video) {
                expanded.push({ type: 'speak-video', author: video.author, permlink: video.permlink });
                continue;
            }
            const tweetId = twitterMap.get(part);
            if (tweetId) {
                expanded.push({ type: 'twitter', tweetId });
                continue;
            }
            const youtubeId = youtubeMap.get(part);
            if (youtubeId) {
                expanded.push({ type: 'youtube', videoId: youtubeId });
                continue;
            }
            if (part) {
                expanded.push({ type: 'html', html: part });
            }
        }
    }
    return expanded;
}
