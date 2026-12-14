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
});
