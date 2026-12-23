import { NextRequest, NextResponse } from 'next/server';

/**
 * API Route to proxy image uploads with fallback support
 * 
 * This route handles image uploads to both images.hive.blog and images.3speak.tv
 * with automatic fallback when the primary service fails.
 * 
 * Benefits:
 * - Keeps API keys server-side (secure)
 * - Avoids CORS issues in development
 * - Provides automatic fallback between services
 */

const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MULTIPART_FRAMING_HEADROOM_BYTES = 1024 * 1024;
const MAX_REQUEST_CONTENT_LENGTH = MAX_IMAGE_UPLOAD_BYTES + MULTIPART_FRAMING_HEADROOM_BYTES;
// Hive gets a shorter budget so a hung Hive plus the 3Speak fallback still
// finish inside the edge proxy's ~100s request timeout.
const HIVE_UPLOAD_TIMEOUT_MS = 25_000;
const THREE_SPEAK_UPLOAD_TIMEOUT_MS = 60_000;
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

class UpstreamTimeoutError extends Error {
  constructor() {
    super('Image upload timed out');
    this.name = 'TimeoutError';
  }
}

function parseContentLength(header: string | null): number | null {
  if (header == null) return null;
  const value = header.trim();
  if (value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

function isNamedTimeout(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'name' in value && (value as { name: unknown }).name === 'TimeoutError';
}

function isTimeoutFailure(error: unknown, signal: AbortSignal): boolean {
  if (isNamedTimeout(error) || isNamedTimeout(signal.reason)) return true;
  if (error instanceof Error && isNamedTimeout(error.cause)) return true;
  return false;
}

type UpstreamSignal = {
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  signal: AbortSignal;
  cleanup: () => void;
};

/**
 * Abort when the client disconnects or `timeoutMs` elapses.
 * A manual controller and timer are used because the built-in combined
 * timeout signals can be garbage-collected on some Node versions, leaving a
 * hung upstream without a deadline. The caller must hold the returned object
 * for the whole upload and call cleanup() once it settles.
 */
function createUpstreamSignal(request: NextRequest, timeoutMs: number): UpstreamSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  }, timeoutMs);
  const onClientAbort = () => controller.abort(request.signal.reason);
  if (request.signal.aborted) {
    controller.abort(request.signal.reason);
  } else {
    request.signal.addEventListener('abort', onClientAbort, { once: true });
  }
  return {
    controller,
    timer,
    signal: controller.signal,
    // Leave the controller alone: the response body may still be needed.
    cleanup: () => {
      clearTimeout(timer);
      request.signal.removeEventListener('abort', onClientAbort);
    },
  };
}

async function consumeErrorResponseBody(response: Response, signal: AbortSignal): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancel failures after a failed body read.
    }
    if (isNamedTimeout(error) || isNamedTimeout(signal.reason)) {
      throw error;
    }
    return '';
  }
}

function rethrowUpstreamError(error: unknown, request: NextRequest, signal: AbortSignal): never {
  if (!request.signal.aborted && isTimeoutFailure(error, signal)) {
    throw new UpstreamTimeoutError();
  }
  throw error;
}

// Upload to images.hive.blog
async function uploadToHive(file: File, username: unknown, signature: unknown, request: NextRequest): Promise<string> {
  const formData = new FormData();
  formData.append('file', file);
  const upstream = createUpstreamSignal(request, HIVE_UPLOAD_TIMEOUT_MS);
  const signal = upstream.signal;

  try {
    const response = await fetch(
      `https://images.hive.blog/${encodeURIComponent(String(username))}/${encodeURIComponent(String(signature))}`,
      {
        method: 'POST',
        body: formData,
        signal,
      }
    );

    if (!response.ok) {
      const errorText = await consumeErrorResponseBody(response, signal);
      throw new Error(`Hive upload failed: ${response.status} - ${errorText}`);
    }

    const data = await response.json();
    return data.url;
  } catch (error) {
    rethrowUpstreamError(error, request, signal);
  } finally {
    upstream.cleanup();
  }
}

// Upload to images.3speak.tv as fallback
async function uploadTo3Speak(file: File, request: NextRequest): Promise<string> {
  const apiKey = process.env.NEXT_PUBLIC_IMAGE_SERVER_API_KEY;
  
  if (!apiKey) {
    throw new Error('IMAGE_SERVER_API_KEY is not configured');
  }

  const formData = new FormData();
  formData.append('image', file);
  const upstream = createUpstreamSignal(request, THREE_SPEAK_UPLOAD_TIMEOUT_MS);
  const signal = upstream.signal;

  try {
    const response = await fetch('https://images.3speak.tv/upload', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
      },
      body: formData,
      signal,
    });

    if (!response.ok) {
      const errorText = await consumeErrorResponseBody(response, signal);
      throw new Error(`3Speak upload failed: ${response.status} - ${errorText}`);
    }

    const data = await response.json();
    
    if (!data.success || !data.url) {
      throw new Error('Invalid response from 3Speak server');
    }

    return data.url;
  } catch (error) {
    rethrowUpstreamError(error, request, signal);
  } finally {
    upstream.cleanup();
  }
}

export async function POST(request: NextRequest) {
  try {
    const contentLength = parseContentLength(request.headers.get('content-length'));
    if (contentLength !== null && contentLength > MAX_REQUEST_CONTENT_LENGTH) {
      return NextResponse.json(
        { error: 'Request body too large' },
        { status: 413 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File;
    const username = formData.get('username') as string;
    const signature = formData.get('signature') as string;

    if (!file) {
      return NextResponse.json(
        { error: 'No file provided' },
        { status: 400 }
      );
    }
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'Invalid upload payload' },
        { status: 400 }
      );
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Unsupported image type. Allowed: jpeg, png, webp, gif, avif' },
        { status: 400 }
      );
    }
    if (file.size <= 0 || file.size > MAX_IMAGE_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: `Image must be between 1 byte and ${MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024)}MB` },
        { status: 400 }
      );
    }

    // Try primary upload to images.hive.blog
    if (username && signature) {
      try {
        const url = await uploadToHive(file, username, signature, request);
        return NextResponse.json({ success: true, url });
      } catch {
        // Continue to fallback, including Hive timeouts
      }
    }

    // Fallback to 3Speak
    try {
      const url = await uploadTo3Speak(file, request);
      return NextResponse.json({ success: true, url, source: '3speak' });
    } catch (fallbackError) {
      if (!request.signal.aborted && isNamedTimeout(fallbackError)) {
        return NextResponse.json(
          { error: 'Image upload timed out' },
          { status: 504 }
        );
      }
      throw fallbackError;
    }

  } catch (error) {
    return NextResponse.json(
      { 
        error: 'Image upload failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}
