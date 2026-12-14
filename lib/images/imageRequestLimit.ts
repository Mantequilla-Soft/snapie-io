import { checkRateLimit, type RateLimitEntry } from '@/lib/http/rateLimit';

/**
 * Shared by `/api/image-proxy` and `/img`. One bucket per visitor so a feed
 * of photos and a cover probe draw from the same 60/min, and rotating
 * `x-forwarded-for` cannot mint a new one (see `trustedClientIp`).
 */
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const rateLimitMap = new Map<string, RateLimitEntry>();

export function allowImageFetch(ip: string): boolean {
    return checkRateLimit(rateLimitMap, ip, RATE_LIMIT, RATE_WINDOW_MS);
}
