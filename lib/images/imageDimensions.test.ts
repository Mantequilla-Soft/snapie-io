import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';

vi.mock('@/lib/images/imageProxy', async () => {
  const actual = await vi.importActual<typeof import('@/lib/images/imageProxy')>('@/lib/images/imageProxy');
  return {
    ...actual,
    fetchProxiedImage: vi.fn(),
  };
});

import { fetchProxiedImage, ImageProxyError } from '@/lib/images/imageProxy';
import {
  extractOriginalImageUrls,
  measureImageBuffer,
  prefetchPostImageDimensions,
  resetImageDimensionCacheForTests,
  resolveImageDimensions,
} from './imageDimensions';
import { IMAGE_PROXY_PATH } from './feedImageSrc';
import markdownRenderer from '@/lib/utils/MarkdownRenderer';

async function png(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#00a8ff' } }).png().toBuffer();
}

afterEach(() => {
  resetImageDimensionCacheForTests();
  vi.mocked(fetchProxiedImage).mockReset();
});

describe('measureImageBuffer', () => {
  it('reads png dimensions and returns null for junk', async () => {
    expect(await measureImageBuffer(await png(80, 40))).toEqual({ width: 80, height: 40 });
    expect(await measureImageBuffer(Buffer.from('not-an-image'))).toBeNull();
  });
});

describe('resolveImageDimensions', () => {
  it('caches a successful lookup and a policy miss', async () => {
    vi.mocked(fetchProxiedImage).mockResolvedValue({
      body: await png(320, 160),
      contentType: 'image/png',
    });
    const url = 'https://files.peakd.com/file/a.png';
    await expect(resolveImageDimensions(url)).resolves.toEqual({ width: 320, height: 160 });
    await expect(resolveImageDimensions(url)).resolves.toEqual({ width: 320, height: 160 });
    expect(fetchProxiedImage).toHaveBeenCalledTimes(1);

    vi.mocked(fetchProxiedImage).mockRejectedValue(new ImageProxyError(403, 'blocked-host'));
    await expect(resolveImageDimensions('http://127.0.0.1/a.png')).resolves.toBeNull();
    await expect(resolveImageDimensions('http://127.0.0.1/a.png')).resolves.toBeNull();
    expect(fetchProxiedImage).toHaveBeenCalledTimes(2);
  });
});

describe('post page pipeline with a Hive photo', () => {
  it('render, measure the original, render again: a 2400px photo gets 1280 and 960 entries', async () => {
    const original = 'https://images.hive.blog/DQmPhoto/wide.png';
    const body = `![wide](${original})`;
    const first = markdownRenderer(body);
    expect(first).toContain(`https://images.hive.blog/960x0/${original}`);

    vi.mocked(fetchProxiedImage).mockResolvedValue({ body: await png(2400, 1200), contentType: 'image/png' });
    const dims = await prefetchPostImageDimensions(first);
    expect(dims).toEqual({ [original]: { width: 2400, height: 1200 } });

    const second = markdownRenderer(body, { imageDimensions: dims });
    expect(second).toContain('width="2400"');
    expect(second).toContain(`https://images.hive.blog/1280x0/${original} 1280w`);
    expect(second).toContain(`https://images.hive.blog/960x0/${original} 960w`);
    expect(second).toContain('aspect-ratio:2400/1200');
  });
});

describe('extractOriginalImageUrls and prefetch', () => {
  it('keys a Hive photo by its original file and measures that, not the 960px wrapper', async () => {
    const original = 'https://images.hive.blog/DQmPhoto/big.jpg';
    const html = `<img src="https://images.hive.blog/960x0/${original}">`;
    expect(extractOriginalImageUrls(html)).toEqual([original]);
    // The same photo bare and wrapped is one entry.
    expect(extractOriginalImageUrls(`${html}<img src="${original}">`)).toEqual([original]);

    vi.mocked(fetchProxiedImage).mockResolvedValue({ body: await png(2400, 1200), contentType: 'image/png' });
    await expect(prefetchPostImageDimensions(html)).resolves.toEqual({
      [original]: { width: 2400, height: 1200 },
    });
    expect(fetchProxiedImage).toHaveBeenCalledTimes(1);
    expect(fetchProxiedImage).toHaveBeenCalledWith(original);
  });


  it('skips hivemoji and fills a map for content images', async () => {
    const original = 'https://files.peakd.com/file/a.jpg';
    const src = `${IMAGE_PROXY_PATH}?url=${encodeURIComponent(original)}`;
    const html = `<img src="${src}"><img class="hivemoji__img" src="${src}">`;
    expect(extractOriginalImageUrls(html)).toEqual([original]);

    vi.mocked(fetchProxiedImage).mockResolvedValue({
      body: await png(100, 50),
      contentType: 'image/png',
    });
    await expect(prefetchPostImageDimensions(html)).resolves.toEqual({
      [original]: { width: 100, height: 50 },
    });
  });

  it('returns within the budget, then a later render gets the late result from cache', async () => {
    const original = 'https://files.peakd.com/file/slow.jpg';
    const html = `<img src="${IMAGE_PROXY_PATH}?url=${encodeURIComponent(original)}">`;
    const body = await png(64, 32);
    let finish: (() => void) | undefined;
    vi.mocked(fetchProxiedImage).mockImplementation(
      () => new Promise((resolve) => {
        finish = () => resolve({ body, contentType: 'image/png' });
      }),
    );

    const started = Date.now();
    const first = await prefetchPostImageDimensions(html, 40);
    expect(first).toEqual({});
    expect(Date.now() - started).toBeLessThan(1000);

    // A concurrent render while the download is still running shares it.
    const second = prefetchPostImageDimensions(html, 1000);
    finish?.();
    await expect(second).resolves.toEqual({ [original]: { width: 64, height: 32 } });
    expect(fetchProxiedImage).toHaveBeenCalledTimes(1);
    // The first render's map was not changed after it returned.
    expect(first).toEqual({});
    // And the next render is a synchronous cache hit.
    await expect(prefetchPostImageDimensions(html, 1)).resolves.toEqual({ [original]: { width: 64, height: 32 } });
    expect(fetchProxiedImage).toHaveBeenCalledTimes(1);
  });

  it('clears its timer when every image resolves early', async () => {
    const original = 'https://files.peakd.com/file/fast.jpg';
    const html = `<img src="${IMAGE_PROXY_PATH}?url=${encodeURIComponent(original)}">`;
    vi.mocked(fetchProxiedImage).mockResolvedValue({ body: await png(20, 10), contentType: 'image/png' });
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    await expect(prefetchPostImageDimensions(html, 5000)).resolves.toEqual({ [original]: { width: 20, height: 10 } });
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });

  it('measures at most six uncached images per render', async () => {
    const urls = Array.from({ length: 9 }, (_, i) => `https://files.peakd.com/file/${i}.jpg`);
    const html = urls.map((u) => `<img src="${IMAGE_PROXY_PATH}?url=${encodeURIComponent(u)}">`).join('');
    vi.mocked(fetchProxiedImage).mockResolvedValue({ body: await png(10, 10), contentType: 'image/png' });
    const out = await prefetchPostImageDimensions(html, 1000);
    expect(Object.keys(out).sort()).toEqual(urls.slice(0, 6).sort());
    expect(fetchProxiedImage).toHaveBeenCalledTimes(6);
  });
});
