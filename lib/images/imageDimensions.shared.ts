/**
 * Browser-safe image-dimension helpers. Do not import the server module
 * (`imageDimensions.ts`) from client components — it pulls in sharp and the
 * proxy's Node SSRF stack.
 */
import { IMAGE_PROXY_PATH, originalUrlFromDisplaySrc, unwrapHiveDisplayUrl } from '@/lib/images/feedImageSrc';

export type ImageSize = { width: number; height: number };
export type ImageSizeMap = Record<string, ImageSize>;

export const POST_IMAGE_PREFETCH_MAX = 12;

export function originalUrlFromProxySrc(src: string): string | null {
  const trimmed = src.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed, 'https://snapie.invalid');
    if (url.pathname !== IMAGE_PROXY_PATH) return null;
    const original = url.searchParams.get('url');
    return original && original.length > 0 ? original : null;
  } catch {
    return null;
  }
}

const IMG_TAG = /<img\b[^>]*>/gi;

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i').exec(tag);
  return match ? match[2] : null;
}

function classList(tag: string): string[] {
  return (attr(tag, 'class') ?? '').split(/\s+/).filter(Boolean);
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/**
 * Upstream image URLs from proxied post-body `<img>` tags, excluding hivemoji.
 * A Hive photo is keyed by the original file, not the `960x0` wrapper the
 * rewrite puts in the HTML. Measuring the wrapper would report at most 960px.
 */
export function extractOriginalImageUrls(html: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const tag of html.match(IMG_TAG) ?? []) {
    if (classList(tag).some((name) => name.includes('hivemoji'))) continue;
    const src = attr(tag, 'src');
    if (!src) continue;
    const decoded = decodeHtml(src);
    const found = originalUrlFromProxySrc(decoded)
      ?? originalUrlFromDisplaySrc(decoded)
      ?? (decoded.startsWith('https://images.hive.blog/') ? decoded : null);
    const original = found ? (unwrapHiveDisplayUrl(found) ?? found) : null;
    if (!original || seen.has(original)) continue;
    seen.add(original);
    urls.push(original);
  }
  return urls;
}
