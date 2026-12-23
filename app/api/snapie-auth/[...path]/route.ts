import { NextRequest, NextResponse } from 'next/server'
import { trustedClientIp } from '@/lib/http/rateLimit'

const BASE = process.env.SNAPIE_AUTH_URL

if (!BASE && process.env.NODE_ENV === 'production') {
  console.warn('SNAPIE_AUTH_URL is not set — Snapie Auth proxy will fail')
}

const SESSION_COOKIE = 'snapieauth_session'
// Room for a maximum-size comment op (64K-character body with multi-byte
// UTF-8 and JSON escaping, plus title, json_metadata, and the op wrapper).
const MAX_REQUEST_BODY_BYTES = 256 * 1024
const MAX_UPSTREAM_BODY_BYTES = 2 * 1024 * 1024
const DEFAULT_PROXY_TIMEOUT_MS = 10_000

function stripDomain(setCookieHeader: string): string {
  return setCookieHeader.replace(/;\s*domain=[^;]*/gi, '');
}

function hasSessionCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false
  return cookieHeader.split(';').some((part) => {
    const trimmed = part.trim()
    const eq = trimmed.indexOf('=')
    if (eq <= 0) return false
    return trimmed.slice(0, eq) === SESSION_COOKIE && trimmed.slice(eq + 1).length > 0
  })
}

// GET /auth/me with no session cookie is a 401 from the auth service before
// any user lookup. Answer here so guests and wallet sessions do not spend
// the shared upstream auth allowance. A 200 with no user keeps that request
// out of the browser console; getMe() still throws 401 so the client backs
// off. The cookie is httpOnly, so the check has to live on the proxy — the
// client cannot see it.
function isAnonymousSessionCheck(req: NextRequest, path: string[]): boolean {
  return req.method === 'GET'
    && path.length === 2
    && path[0] === 'auth'
    && path[1] === 'me'
    && !hasSessionCookie(req.headers.get('cookie'))
}

function isLimitHeader(name: string): boolean {
  const lower = name.toLowerCase()
  return lower === 'retry-after' || lower === 'ratelimit' || lower.startsWith('ratelimit-')
}

function proxyTimeoutMs(): number {
  const raw = process.env.SNAPIE_AUTH_PROXY_TIMEOUT_MS
  if (raw == null || raw === '') return DEFAULT_PROXY_TIMEOUT_MS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_PROXY_TIMEOUT_MS
  return parsed
}

function parseContentLength(value: string | null): number | null {
  if (value == null || value.trim() === '') return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function cancelQuietly(
  target: { cancel: (reason?: unknown) => Promise<void> } | null | undefined,
): Promise<void> {
  if (!target) return
  try {
    await target.cancel()
  } catch {
    // Already closed or locked; nothing left to drain.
  }
}

function clientClosedResponse(): NextResponse {
  return NextResponse.json({ error: 'client_aborted' }, { status: 499 })
}

function timeoutResponse(): NextResponse {
  return NextResponse.json({ error: 'proxy_upstream_timeout' }, { status: 504 })
}

function abortResponse(req: NextRequest, timeoutSignal: AbortSignal): NextResponse | null {
  if (req.signal.aborted) return clientClosedResponse()
  if (timeoutSignal.aborted) return timeoutResponse()
  return null
}

function combineAbortSignals(
  timeoutController: AbortController,
  clientSignal: AbortSignal,
): { signal: AbortSignal; dispose: () => void } {
  if (typeof AbortSignal.any === 'function') {
    return {
      signal: AbortSignal.any([timeoutController.signal, clientSignal]),
      dispose: () => {},
    }
  }

  const onAbort = () => timeoutController.abort()
  if (clientSignal.aborted) timeoutController.abort()
  else clientSignal.addEventListener('abort', onAbort)
  return {
    signal: timeoutController.signal,
    dispose: () => clientSignal.removeEventListener('abort', onAbort),
  }
}

async function readCappedRequestBody(req: NextRequest): Promise<string | NextResponse> {
  const declared = parseContentLength(req.headers.get('content-length'))
  if (declared != null && declared > MAX_REQUEST_BODY_BYTES) {
    return NextResponse.json({ error: 'too_large' }, { status: 413 })
  }

  if (!req.body) return ''

  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > MAX_REQUEST_BODY_BYTES) {
        await cancelQuietly(reader)
        return NextResponse.json({ error: 'too_large' }, { status: 413 })
      }
      chunks.push(value)
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // Reader already cancelled or closed.
    }
  }

  return new TextDecoder().decode(concatChunks(chunks, total))
}

async function readCappedUpstreamBody(
  res: Response,
  req: NextRequest,
  signal: AbortSignal,
  timeoutSignal: AbortSignal,
): Promise<Uint8Array | NextResponse> {
  const declared = parseContentLength(res.headers.get('content-length'))
  if (declared != null && declared > MAX_UPSTREAM_BODY_BYTES) {
    await cancelQuietly(res.body)
    return NextResponse.json({ error: 'proxy_upstream_response_too_large' }, { status: 502 })
  }

  if (!res.body) return new Uint8Array(0)

  const reader = res.body.getReader()
  const onAbort = () => {
    void cancelQuietly(reader)
  }
  const aborted = abortResponse(req, timeoutSignal)
  if (aborted) {
    await cancelQuietly(reader)
    return aborted
  }
  signal.addEventListener('abort', onAbort)

  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      const interrupted = abortResponse(req, timeoutSignal)
      if (interrupted) {
        await cancelQuietly(reader)
        return interrupted
      }
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > MAX_UPSTREAM_BODY_BYTES) {
        await cancelQuietly(reader)
        return NextResponse.json({ error: 'proxy_upstream_response_too_large' }, { status: 502 })
      }
      chunks.push(value)
    }
  } catch (err) {
    const interrupted = abortResponse(req, timeoutSignal)
    if (interrupted) {
      await cancelQuietly(reader)
      return interrupted
    }
    throw err
  } finally {
    signal.removeEventListener('abort', onAbort)
    try {
      reader.releaseLock()
    } catch {
      // Reader already cancelled or closed.
    }
  }

  return concatChunks(chunks, total)
}

async function proxy(req: NextRequest, path: string[]): Promise<NextResponse> {
  if (isAnonymousSessionCheck(req, path)) {
    return NextResponse.json({ user: null })
  }

  if (!BASE) {
    return NextResponse.json({ error: 'snapie_auth_not_configured' }, { status: 503 })
  }

  const upstream = `${BASE}/api/${path.join('/')}`
  const qs = req.nextUrl.searchParams.toString()
  const url = qs ? `${upstream}?${qs}` : upstream

  const rawCookies = req.headers.get('cookie') ?? ''
  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)

  // Only forward Snapie Auth cookies — never leak unrelated session cookies.
  const SNAPIE_COOKIE_NAMES = ['snapieauth_session', 'snapieauth_csrf']
  const filteredCookies = rawCookies
    .split(';')
    .map((c) => c.trim())
    .filter((c) => SNAPIE_COOKIE_NAMES.some((n) => c.startsWith(n + '=')))
    .join('; ')

  const fwdHeaders: Record<string, string> = {}
  if (filteredCookies) fwdHeaders['Cookie'] = filteredCookies
  // Forward only the Cloudflare-verified visitor IP as a single value.
  // x-forwarded-for here ends with the Cloudflare edge address (nginx appends
  // $remote_addr), which would make every visitor behind that edge share one
  // snapie-auth rate-limit bucket.
  const clientIp = trustedClientIp(req.headers)
  if (clientIp !== 'unknown') fwdHeaders['X-Forwarded-For'] = clientIp
  if (isMutating) {
    const ct = req.headers.get('content-type')
    if (ct) fwdHeaders['Content-Type'] = ct
    const m = rawCookies.match(/snapieauth_csrf=([^;]+)/)
    if (m) {
      try {
        fwdHeaders['x-csrf-token'] = decodeURIComponent(m[1])
      } catch {
        // Malformed percent-encoding — skip injecting the token
      }
    }
  }

  let body: string | undefined
  if (isMutating) {
    const read = await readCappedRequestBody(req)
    if (typeof read !== 'string') return read
    body = read || undefined
  }

  if (req.signal.aborted) return clientClosedResponse()

  const timeoutController = new AbortController()
  const timeout = setTimeout(() => timeoutController.abort(), proxyTimeoutMs())
  const { signal, dispose } = combineAbortSignals(timeoutController, req.signal)

  try {
    let res: Response
    try {
      res = await fetch(url, {
        method: req.method,
        headers: fwdHeaders,
        body: body || undefined,
        signal,
      })
    } catch (err) {
      const interrupted = abortResponse(req, timeoutController.signal)
      if (interrupted) return interrupted
      console.error('[snapie-auth proxy] upstream error:', err)
      return NextResponse.json({ error: 'proxy_upstream_error' }, { status: 502 })
    }

    const resBody = await readCappedUpstreamBody(res, req, signal, timeoutController.signal)
    if (!(resBody instanceof Uint8Array)) return resBody

    const payload = new ArrayBuffer(resBody.byteLength)
    new Uint8Array(payload).set(resBody)
    const next = new NextResponse(payload, { status: res.status })

    const ct = res.headers.get('content-type')
    if (ct) next.headers.set('content-type', ct)

    // Surface the auth service's own limit so clients and logs can see it.
    res.headers.forEach((value, key) => {
      if (isLimitHeader(key)) next.headers.set(key, value)
    })

    // Forward Set-Cookie headers, stripping Domain so they land on our domain.
    // getSetCookie() returns an array (one entry per Set-Cookie header).
    const cookies: string[] =
      typeof (res.headers as any).getSetCookie === 'function'
        ? (res.headers as any).getSetCookie()
        : [res.headers.get('set-cookie')].filter(Boolean)

    for (const c of cookies) {
      if (c) next.headers.append('set-cookie', stripDomain(c))
    }

    return next
  } finally {
    clearTimeout(timeout)
    dispose()
  }
}

export async function GET(req: NextRequest, props: { params: Promise<{ path: string[] }> }) {
  const params = await props.params;
  return proxy(req, params.path)
}
export async function POST(req: NextRequest, props: { params: Promise<{ path: string[] }> }) {
  const params = await props.params;
  return proxy(req, params.path)
}
export async function PUT(req: NextRequest, props: { params: Promise<{ path: string[] }> }) {
  const params = await props.params;
  return proxy(req, params.path)
}
export async function PATCH(req: NextRequest, props: { params: Promise<{ path: string[] }> }) {
  const params = await props.params;
  return proxy(req, params.path)
}
export async function DELETE(req: NextRequest, props: { params: Promise<{ path: string[] }> }) {
  const params = await props.params;
  return proxy(req, params.path)
}
