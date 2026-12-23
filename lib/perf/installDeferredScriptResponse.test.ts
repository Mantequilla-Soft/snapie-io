import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDeferredScriptResponse } from './installDeferredScriptResponse.js';

const HTML = '<!DOCTYPE html><html><head><script src="/_next/static/chunks/app-aaa.js" async=""></script></head><body><p>Hello</p></body></html>';

installDeferredScriptResponse();

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no port');
      resolve(address.port);
    });
  });
}

describe('installDeferredScriptResponse', () => {
  const servers: Array<ReturnType<typeof createServer>> = [];
  let previousFlag: string | undefined;
  beforeEach(() => {
    previousFlag = process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS;
    process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS = '1';
  });
  afterEach(() => {
    if (previousFlag === undefined) delete process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS;
    else process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS = previousFlag;
  });
  afterAll(async () => {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  });

  it('rewrites a plain HTML document', async () => {
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(HTML);
    });
    servers.push(server);
    const port = await listen(server);
    const res = await fetch(`http://127.0.0.1:${port}/`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');
    expect(text).not.toContain('<script src="/_next/static/chunks/app-aaa.js"');
    expect(text).toContain('<p>Hello</p>');
  });

  it('rewrites the head immediately and does not hold a late body', async () => {
    const head = '<!DOCTYPE html><html><head><script src="/_next/static/chunks/app-aaa.js" async=""></script></head>';
    const tail = '<body><script src="/_next/static/chunks/body-bbb.js" async=""></script><img src="/photo.jpg" fetchpriority="high"/></body></html>';
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.write(head);
      setTimeout(() => res.end(tail), 600);
    });
    servers.push(server);
    const port = await listen(server);
    const started = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/blog`);
    const reader = res.body!.getReader();
    const first = await reader.read();
    const firstText = new TextDecoder().decode(first.value);
    expect(Date.now() - started).toBeLessThan(500);
    expect(firstText).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');
    expect(firstText).not.toContain('<img');
    let rest = '';
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += new TextDecoder().decode(r.value);
    expect(rest).toContain('data-snapie-src="/_next/static/chunks/body-bbb.js"');
    expect(rest).not.toContain('<script src="/_next/static/chunks/body-bbb.js"');
    expect(rest).toContain('<img src="/photo.jpg" fetchpriority="high"/>');
  });

  it('leaves body scripts executable when the head gets no release script', async () => {
    const head = '<!DOCTYPE html><html><head><link rel="preload" href="/_next/static/chunks/app-aaa.js" as="script"/></head>';
    const tail = '<body><script src="/_next/static/chunks/app-aaa.js" async=""></script></body></html>';
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.write(head);
      setTimeout(() => res.end(tail), 300);
    });
    servers.push(server);
    const port = await listen(server);
    const text = await (await fetch(`http://127.0.0.1:${port}/blog`)).text();
    expect(text).toContain('<script src="/_next/static/chunks/app-aaa.js"');
    expect(text).not.toContain('data-snapie-src');
  });

  it('keeps a multibyte character split across rewritten chunks', async () => {
    const head = '<!DOCTYPE html><html><head><script src="/_next/static/chunks/app-aaa.js" async=""></script></head>';
    const bee = Buffer.from('🐝');
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.write(head);
      setTimeout(() => {
        res.write(Buffer.concat([Buffer.from('<body><script src="/_next/static/chunks/b.js" async=""></script><p>'), bee.subarray(0, 2)]));
        res.end(Buffer.concat([bee.subarray(2), Buffer.from('</p></body></html>')]));
      }, 50);
    });
    servers.push(server);
    const port = await listen(server);
    const text = await (await fetch(`http://127.0.0.1:${port}/blog`)).text();
    expect(text).toContain('<p>🐝</p>');
    expect(text).toContain('data-snapie-src="/_next/static/chunks/b.js"');
  });

  it('moves a late image preload into the head when the document arrives whole', async () => {
    const html = '<!DOCTYPE html><html><head><script src="/_next/static/chunks/app-aaa.js" async=""></script></head><body><link rel="preload" href="/photo.jpg" as="image" fetchPriority="high"/><p>Hi</p></body></html>';
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(html);
    });
    servers.push(server);
    const text = await (await fetch(`http://127.0.0.1:${await listen(server)}/blog`)).text();
    expect(text.indexOf('href="/photo.jpg"')).toBeLessThan(text.indexOf('</head>'));
    expect(text).toContain('<p>Hi</p>');
  });

  it('streams the early HTML through when the rest of the document is slow', async () => {
    const head = '<!DOCTYPE html><html><head><script src="/_next/static/chunks/app-aaa.js" async=""></script></head><body><script src="/_next/static/chunks/body-bbb.js" async=""></script><img src="/photo.jpg"/>';
    const tail = '<p>late</p></body></html>';
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.write(head);
      setTimeout(() => res.end(tail), 600);
    });
    servers.push(server);
    const port = await listen(server);

    const started = Date.now();
    const res = await fetch(`http://127.0.0.1:${port}/`);
    const reader = res.body!.getReader();
    const first = await reader.read();
    const firstAt = Date.now() - started;
    const firstText = new TextDecoder().decode(first.value);
    expect(firstText).toContain('<img src="/photo.jpg"/>');
    expect(firstText).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');
    expect(firstText).toContain('data-snapie-src="/_next/static/chunks/body-bbb.js"');
    expect(firstText).not.toContain('<script src="/_next/static/chunks/app-aaa.js"');
    expect(firstText).not.toContain('<script src="/_next/static/chunks/body-bbb.js"');
    expect(firstAt).toBeLessThan(500);

    let rest = '';
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += new TextDecoder().decode(r.value);
    expect(rest).toContain('<p>late</p>');
  });

  it('rewrites a gzipped blog document when the rest arrives after the head budget', async () => {
    const html = '<!DOCTYPE html><html><head><script src="/_next/static/chunks/app-aaa.js" async=""></script></head><body><link rel="preload" href="/photo.jpg" as="image" fetchPriority="high"/><p>Hi</p></body></html>';
    const gz = gzipSync(html);
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('content-encoding', 'gzip');
      res.write(gz.subarray(0, 24));
      setTimeout(() => res.end(gz.subarray(24)), 250);
    });
    servers.push(server);
    const started = Date.now();
    const text = await (await fetch(`http://127.0.0.1:${await listen(server)}/blog`)).text();
    expect(Date.now() - started).toBeGreaterThanOrEqual(200);
    expect(text.indexOf('href="/photo.jpg"')).toBeLessThan(text.indexOf('</head>'));
    expect(text).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');
    expect(text).toContain('<p>Hi</p>');
  });

  it('rewrites a gzipped HTML document and leaves javascript alone', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/app.js') {
        res.setHeader('content-type', 'application/javascript');
        res.setHeader('content-encoding', 'gzip');
        res.end(gzipSync('console.log(1)'));
        return;
      }
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('content-encoding', 'gzip');
      const gz = gzipSync(HTML);
      res.write(gz.subarray(0, 20));
      res.end(gz.subarray(20));
    });
    servers.push(server);
    const port = await listen(server);

    const js = await fetch(`http://127.0.0.1:${port}/app.js`);
    expect(await js.text()).toBe('console.log(1)');

    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    expect(html).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');
    expect(html).toContain('DOMContentLoaded');
  });

  it('replaces Content-Length when writeHead already advertised the original size', async () => {
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('content-length', String(Buffer.byteLength(HTML)));
      res.writeHead(200);
      res.end(HTML);
    });
    servers.push(server);
    const port = await listen(server);
    const res = await fetch(`http://127.0.0.1:${port}/`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(Number(res.headers.get('content-length'))).toBe(Buffer.byteLength(text));
    expect(text).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');
    expect(text).toContain('</body></html>');
    expect(text).toContain('DOMContentLoaded');
  });

  it('rewrites home when the flag is unset and leaves scripts when it is 0', async () => {
    delete process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS;
    const on = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.writeHead(200);
      res.end(HTML);
    });
    servers.push(on);
    const onText = await (await fetch(`http://127.0.0.1:${await listen(on)}/`)).text();
    expect(onText).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');

    process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS = '0';
    const off = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.writeHead(200);
      res.end(HTML);
    });
    servers.push(off);
    const offText = await (await fetch(`http://127.0.0.1:${await listen(off)}/`)).text();
    expect(offText).toContain('<script src="/_next/static/chunks/app-aaa.js" async=""></script>');
    expect(offText).not.toContain('data-snapie-src');
  });

  it('rewrites the blog document the same way as home', async () => {
    delete process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS;
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.writeHead(200);
      res.end(HTML);
    });
    servers.push(server);
    const text = await (await fetch(`http://127.0.0.1:${await listen(server)}/blog`)).text();
    expect(text).toContain('data-snapie-src="/_next/static/chunks/app-aaa.js"');
    expect(text).toContain('DOMContentLoaded');
  });

  it('leaves scripts executable when the head never arrives in time', async () => {
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.write('<!DOCTYPE html><html><head><meta charset="utf-8">');
      setTimeout(() => {
        res.end('<script src="/_next/static/chunks/app-aaa.js" async=""></script></head><body><p>Hi</p></body></html>');
      }, 250);
    });
    servers.push(server);
    const text = await (await fetch(`http://127.0.0.1:${await listen(server)}/`)).text();
    expect(text).toContain('<script src="/_next/static/chunks/app-aaa.js" async=""></script>');
    expect(text).not.toContain('data-snapie-src');
    expect(text).toContain('<p>Hi</p>');
  });

  it('does not rewrite HTML for routes other than home and blog', async () => {
    delete process.env.SNAPIE_DEFER_FRAMEWORK_SCRIPTS;
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.writeHead(200);
      res.end(HTML);
    });
    servers.push(server);
    const port = await listen(server);
    const text = await (await fetch(`http://127.0.0.1:${port}/games/snapie-blocks`)).text();
    expect(text).toContain('<script src="/_next/static/chunks/app-aaa.js" async=""></script>');
    expect(text).not.toContain('data-snapie-src');
    expect(text).toContain('<p>Hello</p>');
  });

  it('clears the rewrite buffer after a normal finish', async () => {
    let captured: import('node:http').ServerResponse | undefined;
    const server = createServer((_req, res) => {
      captured = res;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.write(HTML.slice(0, 24));
      res.end(HTML.slice(24));
    });
    servers.push(server);
    const port = await listen(server);
    const text = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    expect(text).toContain('<p>Hello</p>');
    expect(captured).toBeDefined();
    await finished(captured!);
    expect(deferredBuffer(captured!)).toBeUndefined();
  });

  it('clears the rewrite buffer and timer when the client disconnects early', async () => {
    let captured: import('node:http').ServerResponse | undefined;
    let resolveClosed: () => void = () => {};
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    const server = createServer((_req, res) => {
      captured = res;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.write('<!DOCTYPE html><html><head><meta charset="utf-8">');
      res.once('close', () => resolveClosed());
    });
    servers.push(server);
    const port = await listen(server);

    const ac = new AbortController();
    const pending = fetch(`http://127.0.0.1:${port}/`, { signal: ac.signal }).catch(() => undefined);

    const started = Date.now();
    while (!captured || !deferredBuffer(captured)) {
      if (Date.now() - started > 1000) throw new Error('response never buffered');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const state = deferredBuffer(captured!) as { chunks: unknown[]; timer: ReturnType<typeof setTimeout> | null };
    expect(state.chunks.length).toBeGreaterThan(0);
    expect(state.timer).toBeTruthy();

    ac.abort();
    await pending;
    await closed;
    expect(state.chunks).toEqual([]);
    expect(state.timer).toBeNull();
    expect(deferredBuffer(captured!)).toBeUndefined();
  });

  it.each([
    ['plain', false],
    ['gzip', true],
  ])('passes %s writes straight through after the client disconnects', async (_label, gzip) => {
    let captured: import('node:http').ServerResponse | undefined;
    let resolveClosed: () => void = () => {};
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    const server = createServer((_req, res) => {
      captured = res;
      res.on('error', () => {});
      res.setHeader('content-type', 'text/html; charset=utf-8');
      if (gzip) {
        res.setHeader('content-encoding', 'gzip');
        res.write(gzipSync(HTML).subarray(0, 20));
      } else {
        res.write('<!DOCTYPE html><html><head><meta charset="utf-8">');
      }
      res.once('close', () => resolveClosed());
    });
    servers.push(server);
    const port = await listen(server);

    const ac = new AbortController();
    const pending = fetch(`http://127.0.0.1:${port}/`, { signal: ac.signal }).catch(() => undefined);

    const started = Date.now();
    while (!captured || !deferredBuffer(captured)) {
      if (Date.now() - started > 1000) throw new Error('response never buffered');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    ac.abort();
    await pending;
    await closed;
    expect(captured!.destroyed).toBe(true);
    expect(deferredBuffer(captured!)).toBeUndefined();

    const timerSpy = vi.spyOn(globalThis, 'setTimeout');
    let writeError: Error | null | undefined;
    let result: boolean;
    try {
      result = captured!.write(gzip ? gzipSync(HTML) : HTML, (error) => {
        writeError = error;
      });
      expect(timerSpy).not.toHaveBeenCalled();
    } finally {
      timerSpy.mockRestore();
    }
    expect(result).toBe(false);
    expect(deferredBuffer(captured!)).toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));
    expect(writeError).toBeTruthy();
    expect(deferredBuffer(captured!)).toBeUndefined();
  });
});

function deferredBuffer(res: import('node:http').ServerResponse) {
  const symbol = Object.getOwnPropertySymbols(res).find((item) => item.description === 'snapieDeferredScriptsBuffer');
  return symbol ? (res as unknown as Record<symbol, unknown>)[symbol] : undefined;
}

function finished(res: import('node:http').ServerResponse) {
  if (res.writableFinished || res.closed) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => resolve();
    res.once('finish', done);
    res.once('close', done);
  });
}
