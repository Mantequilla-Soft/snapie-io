import { describe, expect, it } from 'vitest';
import {
    cachedDisplayImagePath,
    FEED_DISPLAY_WIDTH,
    IMAGE_PROXY_PATH,
    cachedDisplaySrcSet,
    hiveDisplaySrcSet,
    parseCachedDisplayImagePath,
    resolveDisplayImageSrc,
    resolveFeedImageSrc,
    unwrapHiveDisplayUrl,
} from './feedImageSrc';

describe('resolveFeedImageSrc', () => {
    it('rewrites an absolute http(s) image onto the same-origin proxy', () => {
        expect(resolveFeedImageSrc('https://example.com/pic.jpg')).toEqual({
            src: `${IMAGE_PROXY_PATH}?url=${encodeURIComponent('https://example.com/pic.jpg')}`,
            unoptimized: false,
        });
        expect(resolveFeedImageSrc('http://cdn.example.com/a%20b.png')).toEqual({
            src: `${IMAGE_PROXY_PATH}?url=${encodeURIComponent('http://cdn.example.com/a%20b.png')}`,
            unoptimized: false,
        });
    });

    it('leaves a query-less same-origin path alone so next/image can optimize it', () => {
        expect(resolveFeedImageSrc('/logo.png')).toEqual({ src: '/logo.png', unoptimized: false });
    });

    it('does not send other query-bearing local paths through the optimizer', () => {
        expect(resolveFeedImageSrc('/images/hero.webp?x=1')).toEqual({
            src: '/images/hero.webp?x=1',
            unoptimized: true,
        });
    });

    it('does not wrap an already-proxied url a second time', () => {
        const once = resolveFeedImageSrc('https://images.hive.blog/u/meno/avatar/sm');
        expect(resolveFeedImageSrc(once!.src)).toEqual(once);
        expect(resolveFeedImageSrc(`https://snapie.io${once!.src}`)).toEqual(once);
    });

    it('drops the fragment and refuses credentials', () => {
        expect(resolveFeedImageSrc('https://example.com/a.jpg#section')).toEqual({
            src: `${IMAGE_PROXY_PATH}?url=${encodeURIComponent('https://example.com/a.jpg')}`,
            unoptimized: false,
        });
        expect(resolveFeedImageSrc('https://user:pass@example.com/a.jpg')).toBeNull();
    });

    it('refuses non-http schemes, protocol-relative urls, and the optimizer loop', () => {
        expect(resolveFeedImageSrc('javascript:alert(1)')).toBeNull();
        expect(resolveFeedImageSrc('data:image/png;base64,aaaa')).toBeNull();
        expect(resolveFeedImageSrc('file:///etc/passwd')).toBeNull();
        expect(resolveFeedImageSrc('//evil.example/a.jpg')).toBeNull();
        expect(resolveFeedImageSrc('/_next/image?url=/etc/passwd')).toBeNull();
        expect(resolveFeedImageSrc('https://snapie.io/_next/image?url=%2Flogo.png')).toBeNull();
        expect(resolveFeedImageSrc('not a url')).toBeNull();
        expect(resolveFeedImageSrc('')).toBeNull();
    });

    it('does not point next/image at obvious private or metadata hosts', () => {
        expect(resolveFeedImageSrc('http://127.0.0.1/secret.jpg')).toBeNull();
        expect(resolveFeedImageSrc('http://192.168.0.180/photo.jpg')).toBeNull();
        expect(resolveFeedImageSrc('http://10.0.0.5/a.png')).toBeNull();
        expect(resolveFeedImageSrc('http://169.254.169.254/latest/meta-data')).toBeNull();
        expect(resolveFeedImageSrc('http://localhost/a.jpg')).toBeNull();
        expect(resolveFeedImageSrc('http://nas.local/a.jpg')).toBeNull();
        expect(resolveFeedImageSrc('http://metadata.google.internal/computeMetadata/v1/')).toBeNull();
        expect(resolveFeedImageSrc('http://[::1]/a.jpg')).toBeNull();
    });

    it('does not treat a public hostname that starts with a private-looking label as private', () => {
        expect(resolveFeedImageSrc('https://10.example.com/a.jpg')).toEqual({
            src: `${IMAGE_PROXY_PATH}?url=${encodeURIComponent('https://10.example.com/a.jpg')}`,
            unoptimized: false,
        });
    });
});

describe('resolveDisplayImageSrc', () => {
    const hiveFile = 'https://images.hive.blog/DQmf1hNe/20261209_091259.jpg';

    it('loads a Hive photo from the Hive CDN at the card width', () => {
        expect(resolveDisplayImageSrc(hiveFile)).toEqual({
            src: `https://images.hive.blog/${FEED_DISPLAY_WIDTH}x0/${hiveFile}`,
            unoptimized: true,
        });
    });

    it('does not wrap an avatar, a GIF, or an already-sized Hive URL', () => {
        const avatar = 'https://images.hive.blog/u/meno/avatar/sm';
        expect(resolveDisplayImageSrc(avatar)?.src).toBe(avatar);
        const gif = 'https://images.hive.blog/anim.gif';
        expect(resolveDisplayImageSrc(gif)?.src).toBe(gif);
        const sized = `https://images.hive.blog/640x0/${hiveFile}`;
        expect(resolveDisplayImageSrc(sized)?.src).toBe(sized);
    });

    it('sends another host to /img at 640px and round-trips the token', () => {
        const original = 'https://i.ecency.com/photo.jpg';
        const resolved = resolveDisplayImageSrc(original);
        expect(resolved).toEqual({
            src: cachedDisplayImagePath(original, FEED_DISPLAY_WIDTH),
            unoptimized: true,
        });
        const path = resolved!.src;
        const file = path.split('/').pop()!;
        expect(parseCachedDisplayImagePath(String(FEED_DISPLAY_WIDTH), file)).toEqual({
            original,
            width: FEED_DISPLAY_WIDTH,
            ext: 'jpg',
        });
        expect(resolveDisplayImageSrc(path)).toEqual(resolved);
    });

    it('keeps a GIF on the proxy so a resize cannot drop frames', () => {
        const gif = 'https://media.giphy.com/media/abc/giphy.gif';
        expect(resolveDisplayImageSrc(gif)).toEqual({
            src: `${IMAGE_PROXY_PATH}?url=${encodeURIComponent(gif)}`,
            unoptimized: true,
        });
    });

    it('still refuses a private host', () => {
        expect(resolveDisplayImageSrc('http://127.0.0.1/secret.jpg')).toBeNull();
        expect(resolveDisplayImageSrc('http://169.254.169.254/latest/meta-data')).toBeNull();
    });
});

describe('unwrapHiveDisplayUrl', () => {
    const ORIGINAL = 'https://images.hive.blog/DQmPhoto/pic.jpg';

    it('returns the original file inside a resizer wrapper', () => {
        expect(unwrapHiveDisplayUrl(`https://images.hive.blog/960x0/${ORIGINAL}`)).toBe(ORIGINAL);
        expect(unwrapHiveDisplayUrl(`https://images.hive.blog/0x0/${ORIGINAL}`)).toBe(ORIGINAL);
    });

    it('is null for anything that is not a wrapped Hive photo', () => {
        expect(unwrapHiveDisplayUrl(ORIGINAL)).toBeNull();
        expect(unwrapHiveDisplayUrl('https://images.hive.blog/960x0/https://example.com/a.jpg')).toBeNull();
        expect(unwrapHiveDisplayUrl('https://example.com/960x0/https://images.hive.blog/a.jpg')).toBeNull();
        expect(unwrapHiveDisplayUrl('https://images.hive.blog/u/someone/avatar')).toBeNull();
        expect(unwrapHiveDisplayUrl('https://images.hive.blog/64x64/https://images.hive.blog/u/someone/avatar')).toBeNull();
        expect(unwrapHiveDisplayUrl('https://images.hive.blog/960x0/https://images.hive.blog/DQm/anim.gif')).toBeNull();
    });

    it('is what resolveDisplayImageSrc wraps', () => {
        const resolved = resolveDisplayImageSrc(ORIGINAL, 960);
        expect(resolved && unwrapHiveDisplayUrl(resolved.src)).toBe(ORIGINAL);
    });
});

describe('display srcsets reach 1280', () => {
    const ORIGINAL = 'https://images.hive.blog/DQmPhoto/pic.jpg';
    const WRAPPED = `https://images.hive.blog/960x0/${ORIGINAL}`;

    it('offers every width up to the real width of a Hive photo', () => {
        const set = hiveDisplaySrcSet(WRAPPED, 2400) ?? '';
        expect(set).toContain(`https://images.hive.blog/1280x0/${ORIGINAL} 1280w`);
        expect(set.split(', ').map((entry) => entry.split(' ')[1])).toEqual(['320w', '640w', '960w', '1280w']);
    });

    it('keeps the original file\'s query on every Hive candidate', () => {
        const display = resolveDisplayImageSrc(`${ORIGINAL}?version=2`, 960)?.src ?? '';
        expect(display).toBe(`https://images.hive.blog/960x0/${ORIGINAL}?version=2`);
        const entries = (hiveDisplaySrcSet(display, 2400) ?? '').split(', ');
        expect(entries).toHaveLength(4);
        for (const entry of entries) expect(entry.split(' ')[0]).toMatch(/\/pic\.jpg\?version=2$/);
        // Query-less files are unchanged.
        expect(hiveDisplaySrcSet(WRAPPED, 2400)).not.toContain('?');
    });

    it('includes the entry that equals the real width, and nothing wider', () => {
        expect((hiveDisplaySrcSet(WRAPPED, 1280) ?? '')).toContain('1280w');
        expect((hiveDisplaySrcSet(WRAPPED, 1000) ?? '')).not.toContain('1280w');
        expect(hiveDisplaySrcSet(WRAPPED, 300)).toBeNull();
    });

    it('does the same for /img files', () => {
        const src = cachedDisplayImagePath('https://example.com/pic.jpg', 640);
        expect(cachedDisplaySrcSet(src, 2400)).toContain('1280w');
        expect(cachedDisplaySrcSet(src, 1000)).not.toContain('1280w');
    });
});
