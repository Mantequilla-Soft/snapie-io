import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { cachedDisplayImagePath, FEED_DISPLAY_WIDTH } from '@/lib/images/feedImageSrc';

vi.mock('@/lib/images/imageProxy', () => {
    class ImageProxyError extends Error {
        readonly status: number;
        readonly code: string;
        constructor(status: number, code: string) {
            super('Image fetch failed');
            this.status = status;
            this.code = code;
        }
    }
    return {
        ImageProxyError,
        fetchProxiedImage: vi.fn(),
    };
});

import { GET } from './route';
import { GET as proxyGET } from '@/app/api/image-proxy/route';
import { DISPLAY_IMAGE_RATE_LIMIT, IMAGE_PROXY_RATE_LIMIT } from '@/lib/images/imageRequestLimit';
import { fetchProxiedImage, ImageProxyError } from '@/lib/images/imageProxy';

function call(path: string, ip = '203.0.113.210') {
    return GET(new NextRequest(new URL(path, 'http://127.0.0.1:3310'), {
        headers: { 'cf-connecting-ip': ip },
    }), { params: Promise.resolve({ width: path.split('/')[2], file: path.split('/')[3] }) });
}

afterEach(() => {
    vi.mocked(fetchProxiedImage).mockReset();
});

describe('GET /img/[width]/[file]', () => {
    it('resizes a photo and marks it cacheable', async () => {
        const body = await sharp({
            create: { width: 800, height: 400, channels: 3, background: '#00a8ff' },
        }).jpeg().toBuffer();
        vi.mocked(fetchProxiedImage).mockResolvedValue({ body, contentType: 'image/jpeg' });
        const original = 'https://i.ecency.com/photo.jpg';
        const path = cachedDisplayImagePath(original, FEED_DISPLAY_WIDTH);
        const res = await call(path);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('image/jpeg');
        expect(res.headers.get('cache-control')).toContain('public');
        expect(res.headers.get('cdn-cache-control')).toBe('public, max-age=86400');
        const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
        expect(meta.width).toBe(FEED_DISPLAY_WIDTH);
        expect(fetchProxiedImage).toHaveBeenCalledWith(original);
    });

    it('does not cache a blocked URL', async () => {
        vi.mocked(fetchProxiedImage).mockRejectedValue(new ImageProxyError(403, 'blocked-ip'));
        const path = cachedDisplayImagePath('http://127.0.0.1/secret.jpg', FEED_DISPLAY_WIDTH);
        const res = await call(path, '203.0.113.211');
        expect(res.status).toBe(403);
        expect(res.headers.get('cache-control')).toBe('no-store');
    });

    it('rejects a width that is not in the allowlist', async () => {
        const file = cachedDisplayImagePath('https://i.ecency.com/photo.jpg', FEED_DISPLAY_WIDTH).split('/').pop()!;
        const res = await call(`/img/1920/${file}`, '203.0.113.212');
        expect(res.status).toBe(400);
        expect(fetchProxiedImage).not.toHaveBeenCalled();
    });

    it('has its own, higher rate limit than /api/image-proxy', async () => {
        expect(DISPLAY_IMAGE_RATE_LIMIT).toBeGreaterThan(IMAGE_PROXY_RATE_LIMIT);
        vi.mocked(fetchProxiedImage).mockRejectedValue(new ImageProxyError(403, 'blocked-ip'));
        const ip = '203.0.113.220';
        const path = cachedDisplayImagePath('https://example.com/p.jpg', FEED_DISPLAY_WIDTH);
        // Past the proxy's limit, a feed screen of photos still loads.
        for (let i = 0; i < IMAGE_PROXY_RATE_LIMIT + 20; i += 1) {
            expect((await call(path, ip)).status).toBe(403);
        }
    });

    it('does not share a bucket with /api/image-proxy, in either direction', async () => {
        vi.mocked(fetchProxiedImage).mockRejectedValue(new ImageProxyError(403, 'blocked-ip'));
        const imgPath = cachedDisplayImagePath('https://example.com/p.jpg', FEED_DISPLAY_WIDTH);
        const proxyUrl = `/api/image-proxy?url=${encodeURIComponent('https://example.com/p.jpg')}`;
        const proxy = (ip: string) => proxyGET(new NextRequest(new URL(proxyUrl, 'http://127.0.0.1:3310'), {
            headers: { 'cf-connecting-ip': ip },
        }));

        // Using up the proxy bucket leaves /img alone.
        const a = '203.0.113.221';
        for (let i = 0; i < IMAGE_PROXY_RATE_LIMIT; i += 1) await proxy(a);
        expect((await proxy(a)).status).toBe(429);
        expect((await call(imgPath, a)).status).toBe(403);

        // And using up /img leaves the proxy (covers, lightbox) alone.
        const b = '203.0.113.222';
        for (let i = 0; i < DISPLAY_IMAGE_RATE_LIMIT; i += 1) await call(imgPath, b);
        const limited = await call(imgPath, b);
        expect(limited.status).toBe(429);
        expect(limited.headers.get('cache-control')).toBe('no-store');
        expect(limited.headers.get('retry-after')).toBe('60');
        expect((await proxy(b)).status).not.toBe(429);
    });
});
