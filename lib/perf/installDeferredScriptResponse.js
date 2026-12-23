const { ServerResponse } = require('http');
const { gzipSync, gunzipSync } = require('zlib');
const {
  deferFrameworkScripts,
  deferStaticScriptTags,
  hoistHighPriorityImagePreloads,
  RELEASE_SCRIPT,
} = require('./deferFrameworkScripts.js');

const INSTALLED = Symbol('snapieDeferredScriptsInstalled');
const BUFFER = Symbol('snapieDeferredScriptsBuffer');
const ALLOW_HEAD = Symbol('snapieDeferredScriptsAllowHead');
const BUFFER_CLEANUP = Symbol('snapieDeferredScriptsBufferCleanup');

/**
 * Home and blog document rewrite. On unless SNAPIE_DEFER_FRAMEWORK_SCRIPTS
 * is exactly "0". Other routes are not buffered or rewritten, so games,
 * posts, and auth pages keep their original streaming response.
 * The server-rendered photo on these two pages does not depend on the scripts.
 */
function frameworkScriptDeferralEnabled() {
  return process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS !== '0';
}

/**
 * How long to wait for `</head>` before giving up on the rewrite. Past this
 * budget, if the head still has not arrived, buffered bytes are sent
 * unchanged and the rest streams through untouched.
 */
const BUFFER_BUDGET_MS = 150;

function rewriteThroughHead(html) {
  html = hoistHighPriorityImagePreloads(html);
  const marker = html.indexOf('</head>');
  if (marker === -1) return null;
  const end = marker + '</head>'.length;
  const head = html.slice(0, end);
  if (!head.includes('<html') || !head.includes('/_next/static/')) return null;
  let transformed = deferFrameworkScripts(head);
  // The body may still contain framework scripts. Drop their head preloads
  // now; the body chunks are rewritten as they stream.
  transformed = transformed.replace(/<link\b[^>]*\brel="preload"[^>]*\bas="script"[^>]*>/g, (tag) => (
    /href="\/_next\/static\//.test(tag) ? '' : tag
  ));
  // Body scripts become placeholders only if something will release them.
  if (!transformed.includes(RELEASE_SCRIPT)) return null;
  return transformed + deferStaticScriptTags(html.slice(end));
}

function transformStreamChunk(chunk, encoding) {
  const buf = toBuffer(chunk, encoding);
  if (isGzip(buf) || !buf.includes('/_next/static/')) return buf;
  // latin1 round-trips bytes exactly, so a multibyte char split across chunks survives.
  const text = buf.toString('latin1');
  const transformed = deferStaticScriptTags(text);
  return transformed === text ? buf : Buffer.from(transformed, 'latin1');
}

function requestPathname(res) {
  const raw = res.req && typeof res.req.url === 'string' ? res.req.url : '';
  const path = raw.split('?')[0] || '/';
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path || '/';
}

/** Home and blog. Their LCP photo is in the HTML; the bundles are for hydration. */
function shouldRewriteDocument(res) {
  if (!frameworkScriptDeferralEnabled() || !isHtml(res)) return false;
  const path = requestPathname(res);
  return path === '/' || path === '/blog';
}

function isHtml(res) {
  const header = res.getHeader('content-type');
  const value = Array.isArray(header) ? header.join(';') : String(header || '');
  return value.includes('text/html');
}

function toBuffer(chunk, encoding) {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === 'string') return Buffer.from(chunk, encoding || 'utf8');
  if (chunk instanceof Uint8Array) return Buffer.from(chunk);
  return Buffer.from(String(chunk ?? ''), encoding || 'utf8');
}

function isGzip(body) {
  return body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b;
}

/**
 * `next start` gzips the document in the compression middleware, which writes
 * already-compressed bytes through ServerResponse. Buffer those bytes, rewrite
 * the HTML, and send one body. Non-HTML responses are untouched.
 *
 * This file is plain JS on purpose: the instrumentation hook is bundled for
 * the edge runtime too, and that bundle cannot import Node builtins. The
 * nodejs runtime loads this file with require() instead.
 */
function installDeferredScriptResponse() {
  if (ServerResponse.prototype[INSTALLED]) return;
  ServerResponse.prototype[INSTALLED] = true;

  const origWrite = ServerResponse.prototype.write;
  const origEnd = ServerResponse.prototype.end;
  const origWriteHead = ServerResponse.prototype.writeHead;

  // Next sends writeHead with the static file's Content-Length before end().
  // The rewritten document is longer, and once those headers are flushed the
  // client truncates the body. Hold the head until end() knows the new length.
  ServerResponse.prototype.writeHead = function writeHead(statusCode, statusMessage, headers) {
    if (!frameworkScriptDeferralEnabled()) return origWriteHead.apply(this, arguments);
    let message;
    let hdrs = headers;
    if (typeof statusMessage === 'string') message = statusMessage;
    else if (statusMessage && typeof statusMessage === 'object') hdrs = statusMessage;

    if (message) this.statusMessage = message;
    this.statusCode = statusCode;
    if (Array.isArray(hdrs)) {
      for (let i = 0; i < hdrs.length; i += 2) this.setHeader(hdrs[i], hdrs[i + 1]);
    } else if (hdrs && typeof hdrs === 'object') {
      for (const [key, value] of Object.entries(hdrs)) this.setHeader(key, value);
    }

    // end() calls writeHead once the rewritten length is set. Only the early
    // call, the one that would freeze the static file's Content-Length, is held.
    // Other routes and non-HTML bodies use the original headers.
    if (this[ALLOW_HEAD] || !shouldRewriteDocument(this)) return origWriteHead.apply(this, arguments);

    this.removeHeader('content-length');
    return this;
  };

  // Give up on the rewrite for this response: send what is buffered unchanged
  // and let every later write/end pass straight through.
  function flushUnmodified(res, state) {
    if (state.passthrough) return;
    state.passthrough = true;
    if (state.timer) clearTimeout(state.timer);
    const held = state.chunks;
    state.chunks = [];
    if (!res.headersSent) {
      // The head was held back for the rewrite. Release it now, chunked.
      res.removeHeader('content-length');
      res[ALLOW_HEAD] = true;
    }
    if (held.length > 0) origWrite.call(res, Buffer.concat(held));
  }

  // Drop buffered body bytes and the budget timer once the response is done.
  // end() already clears BUFFER on the normal path; this covers clients that
  // disconnect before end() so chunks and the timer are not retained.
  function dropBufferState(res) {
    const state = res[BUFFER];
    if (!state) return;
    try {
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      state.chunks = [];
      res[BUFFER] = undefined;
    } catch {
      // A destroyed response must not throw while we release the buffer.
    }
  }

  function attachBufferCleanup(res) {
    if (res[BUFFER_CLEANUP]) return;
    res[BUFFER_CLEANUP] = true;
    const onDone = () => dropBufferState(res);
    res.once('finish', onDone);
    res.once('close', onDone);
  }

  ServerResponse.prototype.write = function write(chunk, encoding, cb) {
    // After a disconnect, close has already dropped the buffer and cleanup
    // will not run again. Buffering now would retain chunks and a timer.
    if (this.destroyed) return origWrite.call(this, chunk, encoding, cb);
    if (!shouldRewriteDocument(this)) return origWrite.call(this, chunk, encoding, cb);
    let callback = cb;
    let enc;
    if (typeof encoding === 'function') callback = encoding;
    else enc = encoding;
    let state = this[BUFFER];
    if (!state) {
      state = { chunks: [], passthrough: false, headRewritten: false, timer: null };
      this[BUFFER] = state;
      attachBufferCleanup(this);
    }
    if (state.passthrough) {
      // Placeholders are only safe after the head rewrite injected the
      // release script. A give-up flush must leave later scripts executable.
      const out = state.headRewritten ? transformStreamChunk(chunk, enc) : toBuffer(chunk, enc);
      return origWrite.call(this, out, callback);
    }

    state.chunks.push(toBuffer(chunk, enc));
    if (rewriteBufferedHead(this, state)) {
      if (callback) callback(null);
      return true;
    }
    // A gzip member cannot be searched until it is complete. Chrome asks for
    // gzip, and the blog body arrives after Hive, past the plain-HTML budget.
    // Flushing early sent Chrome the original document: scripts and a late
    // image preload. Hold the compressed bytes for end().
    const held = Buffer.concat(state.chunks);
    const gzip = isGzip(held) || String(this.getHeader('content-encoding') || '').includes('gzip');
    if (gzip) {
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      if (callback) callback(null);
      return true;
    }
    if (!state.timer) {
      state.timer = setTimeout(() => flushUnmodified(this, state), BUFFER_BUDGET_MS);
      if (typeof state.timer.unref === 'function') state.timer.unref();
    }
    if (callback) callback(null);
    return true;
  };

  // Rewrite the head and flush it as soon as `</head>` is buffered, then
  // let the body stream. Gzipped bodies stay on the end() path: the bytes
  // are not searchable until the whole gzip member has arrived.
  function rewriteBufferedHead(res, state) {
    const buffered = Buffer.concat(state.chunks);
    if (isGzip(buffered)) return false;
    const rewritten = rewriteThroughHead(buffered.toString('latin1'));
    if (rewritten === null) return false;
    state.passthrough = true;
    state.headRewritten = true;
    if (state.timer) clearTimeout(state.timer);
    state.chunks = [];
    if (!res.headersSent) {
      res.removeHeader('content-length');
      res[ALLOW_HEAD] = true;
    }
    origWrite.call(res, Buffer.from(rewritten, 'latin1'));
    return true;
  }

  ServerResponse.prototype.end = function end(chunk, encoding, cb) {
    let data = chunk;
    let enc;
    let callback = cb;
    if (typeof data === 'function') {
      callback = data;
      data = undefined;
    } else if (typeof encoding === 'function') {
      callback = encoding;
    } else {
      enc = encoding;
    }

    if (!shouldRewriteDocument(this)) return origEnd.call(this, data, enc, callback);

    const state = this[BUFFER] || { chunks: [], passthrough: false, headRewritten: false, timer: null };
    this[BUFFER] = undefined;
    if (state.timer) clearTimeout(state.timer);
    if (state.passthrough) {
      const tail = data === undefined || data === null
        ? data
        : (state.headRewritten ? transformStreamChunk(data, enc) : toBuffer(data, enc));
      return origEnd.call(this, tail, callback);
    }
    if (data !== undefined && data !== null) state.chunks.push(toBuffer(data, enc));
    let body = Buffer.concat(state.chunks);
    const gzipped = isGzip(body) || String(this.getHeader('content-encoding') || '').includes('gzip');

    try {
      const html = hoistHighPriorityImagePreloads(
        (gzipped && isGzip(body) ? gunzipSync(body) : body).toString('utf8'),
      );
      if (html.includes('<html') && html.includes('/_next/static/')) {
        const transformed = deferFrameworkScripts(html);
        if (transformed !== html) {
          body = gzipped ? gzipSync(Buffer.from(transformed)) : Buffer.from(transformed);
          if (!this.headersSent) {
            this.removeHeader('content-length');
            this.setHeader('content-length', String(body.length));
          }
        }
      }
    } catch {
      // Send the original bytes if the document cannot be rewritten.
    }

    if (!this.headersSent) {
      this.removeHeader('content-length');
      this.setHeader('content-length', String(body.length));
      this[ALLOW_HEAD] = true;
    }

    return origEnd.call(this, body, callback);
  };
}

module.exports = { installDeferredScriptResponse, frameworkScriptDeferralEnabled };
