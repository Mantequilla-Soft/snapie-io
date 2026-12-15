import { NextRequest, NextResponse } from 'next/server';
import { trustedClientIp } from '@/lib/http/rateLimit';
import { parseCachedDisplayImagePath } from '@/lib/images/feedImageSrc';
import { allowDisplayImageFetch } from '@/lib/images/imageRequestLimit';
import { fetchProxiedImage, ImageProxyError } from '@/lib/images/imageProxy';
import { resizeImageBuffer } from '@/lib/images/imageResize';

export const runtime = 'nodejs';

const PRIVATE_CACHE = { 'Cache-Control': 'no-store' };

/**
 * One resized feed/post photo at a URL Cloudflare will cache.
 *
 * `/img/640/{token}.jpg` ends in an image extension, so the default CDN
 * cache stores it. The token is the upstream URL. The same SSRF checks as
 * `/api/image-proxy` run before any bytes are returned. Errors are
 * `no-store` so a miss is not cached for a day.
 *
 * Rate limited per visitor in its own bucket (`allowDisplayImageFetch`), so
 * a feed of photos does not use up the `/api/image-proxy` limit.
 */
export async function GET(
    request: NextRequest,
    props: { params: Promise<{ width: string; file: string }> },
) {
    const { width, file } = await props.params;
    const parsed = parseCachedDisplayImagePath(width, file);
    if (!parsed) {
        return new NextResponse('Invalid image url', { status: 400, headers: PRIVATE_CACHE });
    }
    if (!allowDisplayImageFetch(trustedClientIp(request.headers))) {
        return new NextResponse('Too many requests', {
            status: 429,
            headers: { ...PRIVATE_CACHE, 'Retry-After': '60' },
        });
    }

    try {
        const image = await fetchProxiedImage(parsed.original);
        const resized = await resizeImageBuffer(image.body, image.contentType, parsed.width);
        return new NextResponse(new Uint8Array(resized.body), {
            status: 200,
            headers: {
                'Content-Type': resized.contentType,
                'Content-Length': String(resized.body.length),
                'Cache-Control': 'public, max-age=86400, s-maxage=86400',
                'CDN-Cache-Control': 'public, max-age=86400',
                'X-Content-Type-Options': 'nosniff',
                'Content-Disposition': 'inline',
                'Content-Security-Policy': "default-src 'none'; sandbox",
            },
        });
    } catch (err) {
        if (err instanceof ImageProxyError) {
            return new NextResponse(err.message, {
                status: err.status,
                headers: PRIVATE_CACHE,
            });
        }
        return new NextResponse('Image fetch failed', { status: 502, headers: PRIVATE_CACHE });
    }
}
