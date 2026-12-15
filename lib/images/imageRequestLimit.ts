import { checkRateLimit, type RateLimitEntry } from '@/lib/http/rateLimit';

/**
 * Per-visitor limits for image requests, keyed on `trustedClientIp` so
 * rotating `x-forwarded-for` cannot mint a new bucket (see rateLimit.ts).
 *
 * `/api/image-proxy` (covers, lightbox, GIFs, probes) is one bucket at
 * 60/min. `/img` (feed and post photos) is its own, higher bucket: one
 * screen of feed cards plus their srcset candidates is dozens of requests,
 * so sharing the 60/min bucket let an ordinary scroll starve covers and the
 * lightbox, and a 429 on a card left a blank tile. The two buckets do not
 * draw from each other.
 */
export const IMAGE_PROXY_RATE_LIMIT = 60;
export const DISPLAY_IMAGE_RATE_LIMIT = 300;
const RATE_WINDOW_MS = 60_000;
const proxyBuckets = new Map<string, RateLimitEntry>();
const displayBuckets = new Map<string, RateLimitEntry>();

/** `/api/image-proxy`. */
export function allowImageFetch(ip: string): boolean {
    return checkRateLimit(proxyBuckets, ip, IMAGE_PROXY_RATE_LIMIT, RATE_WINDOW_MS);
}

/** `/img/{width}/{token}`: feed and post photos. */
export function allowDisplayImageFetch(ip: string): boolean {
    return checkRateLimit(displayBuckets, ip, DISPLAY_IMAGE_RATE_LIMIT, RATE_WINDOW_MS);
}
