import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { createBoundedTtlCache } from '@/lib/http/boundedTtlCache';
import { assertSafeProxyUrl, isBlockedIpAddress } from '@/lib/images/imageProxy';
import type { LcpImageProbe } from '@/lib/images/feedLcp';

const PROBE_TIMEOUT_MS = 1500;
const MAX_REDIRECTS = 3;

/** Reuse HEAD results across visitors. 15 minutes sits in the 10–30 minute window. */
const PROBE_CACHE_TTL_MS = 15 * 60 * 1000;
const PROBE_CACHE_MAX_ENTRIES = 500;

const probeCache = createBoundedTtlCache<LcpImageProbe | null>({
  ttlMs: PROBE_CACHE_TTL_MS,
  maxEntries: PROBE_CACHE_MAX_ENTRIES,
});

/**
 * HEAD the upstream image for Content-Type and Content-Length.
 *
 * Same URL policy as the image proxy: http(s) only, no credentials, no
 * private names, and DNS answers are rejected when any address is blocked.
 * The socket is pinned to the checked address. A failure returns null so
 * the picker can keep a known photo or skip an unclassified URL.
 * This does not download the body. Results, including null, are reused from
 * an in-memory URL cache for 15 minutes, capped at 500 entries.
 */
export async function probeFeedImageHead(rawUrl: string): Promise<LcpImageProbe | null> {
  const cached = probeCache.get(rawUrl);
  if (cached !== undefined) return cached;
  const result = await probeFeedImageHeadUncached(rawUrl);
  probeCache.set(rawUrl, result);
  return result;
}

async function probeFeedImageHeadUncached(rawUrl: string): Promise<LcpImageProbe | null> {
  try {
    let current = rawUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const url = assertSafeProxyUrl(current);
      const records = await lookupWithTimeout(url.hostname);
      if (records.length === 0) return null;
      if (records.some((record) => isBlockedIpAddress(record.address))) return null;
      const chosen = records[0];
      const family: 4 | 6 = chosen.family === 6 ? 6 : 4;
      const head = await headPinned(url, chosen.address, family);
      if (head.status >= 300 && head.status < 400 && head.location && hop < MAX_REDIRECTS) {
        current = new URL(head.location, url).href;
        continue;
      }
      if (head.status < 200 || head.status >= 300) return null;
      return { contentType: head.contentType, contentLength: head.contentLength };
    }
    return null;
  } catch {
    return null;
  }
}

function lookupWithTimeout(hostname: string) {
  return new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dns-timeout')), PROBE_TIMEOUT_MS);
    dnsLookup(hostname, { all: true, verbatim: true }).then(
      (records) => {
        clearTimeout(timer);
        resolve(records);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function headerOne(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw == null || raw === '') return null;
  return raw;
}

function parseLength(value: string | string[] | undefined): number | null {
  const raw = headerOne(value);
  if (raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/** Late socket errors after a probe has settled must not become an
 *  unhandled 'error' event. Module level on purpose: see detach() below. */
function ignoreLateError(): void {}

/**
 * Socket lookup pinned to the address we already checked. A second DNS
 * lookup here would reopen a rebinding window.
 *
 * Built at module level, not inside headPinned: the socket keeps this
 * function in its connect options for its whole life. A closure from
 * headPinned's scope would share that scope's context, and with it the
 * promise's `resolve` and the request options.
 */
function pinnedLookup(address: string, family: 4 | 6): http.RequestOptions['lookup'] {
  const pinned = address;
  const pinnedFamily = family;
  return ((
    _hostname: string,
    options: LookupOptions | ((err: NodeJS.ErrnoException | null, address: string, family: number) => void),
    callback?: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ) => {
    if (typeof options === 'function') {
      options(null, pinned, pinnedFamily);
      return;
    }
    if (!callback) return;
    if (options.all) {
      callback(null, [{ address: pinned, family: pinnedFamily }]);
      return;
    }
    callback(null, pinned, pinnedFamily);
  }) as http.RequestOptions['lookup'];
}

function headPinned(
  target: URL,
  address: string,
  family: 4 | 6,
): Promise<{ status: number; location: string | null; contentType: string | null; contentLength: number | null }> {
  const lib = target.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    let settled = false;
    let req: http.ClientRequest | undefined;

    // Once settled, nothing Node keeps (the request, the socket) may point
    // back into this scope: it holds `resolve`. Remove our listeners and
    // leave only a module-level no-op for late errors.
    function detach(): void {
      if (req) {
        req.off('response', onResponse);
        req.off('error', fail);
        req.on('error', ignoreLateError);
      }
      req = undefined;
    }

    function fail(err: unknown): void {
      if (settled) return;
      settled = true;
      detach();
      reject(err);
    }

    function onResponse(res: http.IncomingMessage): void {
      if (settled) return;
      settled = true;
      res.resume();
      const result = {
        status: res.statusCode ?? 0,
        location: headerOne(res.headers.location),
        contentType: headerOne(res.headers['content-type']),
        contentLength: parseLength(res.headers['content-length']),
      };
      detach();
      resolve(result);
    }

    req = lib.request(
      target,
      {
        method: 'HEAD',
        lookup: pinnedLookup(address, family),
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.1',
          'User-Agent': 'Mozilla/5.0 (compatible; SnapieImageProxy/1.0; +https://snapie.io)',
        },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      },
      onResponse,
    );
    req.on('error', fail);
    req.end();
  });
}
