import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { resolveReplayTargetUrl, validateReplayTargetPath } from '../../src/core/replay.js';
import { formatHostForUrl, validateLoopbackRequest } from '../../src/server/security.js';
import viteConfig from '../../web/vite.config.js';

describe('Replay targetPath SSRF validation', () => {
  const upstream = new URL('http://127.0.0.1:3000/mcp');

  it('accepts omitted and valid relative targetPaths on the upstream origin', () => {
    expect(validateReplayTargetPath(undefined)).toBeUndefined();
    expect(resolveReplayTargetUrl(upstream, undefined).toString()).toBe('http://127.0.0.1:3000/mcp');

    expect(resolveReplayTargetUrl(upstream, '/').toString()).toBe('http://127.0.0.1:3000/');
    expect(resolveReplayTargetUrl(upstream, '/mcp?foo=bar').toString()).toBe(
      'http://127.0.0.1:3000/mcp?foo=bar',
    );
    expect(resolveReplayTargetUrl(upstream, '/messages?sessionId=abc&v=1').toString()).toBe(
      'http://127.0.0.1:3000/messages?sessionId=abc&v=1',
    );
  });

  it.each([
    ['absolute https URL', 'https://evil.example/steal'],
    ['absolute http URL on another port', 'http://127.0.0.1:9999/x'],
    ['protocol-relative URL', '//evil.example/steal'],
    ['triple-slash protocol-relative URL', '///evil.example/steal'],
    ['slash-backslash authority bypass', '/\\evil.example'],
    ['backslash-slash authority bypass', '\\/evil.example'],
    ['embedded backslash', '/mcp\\..\\steal'],
    ['CRLF header injection', '/mcp\r\nX-Injected: 1'],
    ['LF injection', '/\n/evil.example'],
    ['TAB stripping bypass', '/\t/evil.example'],
    ['NUL byte injection', '/mcp\u0000/evil'],
    ['DEL control character', '/mcp\u007f'],
    ['leading space', ' /mcp'],
    ['empty string', ''],
    ['null value', null],
    ['numeric value', 123],
  ])('rejects invalid targetPath (%s)', (_label, badPath) => {
    expect(() => validateReplayTargetPath(badPath)).toThrow(/Invalid targetPath/);
    expect(() => resolveReplayTargetUrl(upstream, badPath)).toThrow(/Invalid targetPath/);
  });

  it('rejects non-http(s) upstream target origins', () => {
    expect(() => resolveReplayTargetUrl(new URL('file:///etc/passwd'), '/mcp')).toThrow(
      /Invalid upstream target/,
    );
  });
});

describe('Dashboard loopback Host/Origin/Sec-Fetch-Site validation', () => {
  const port = 4820;

  it('allows valid loopback Host headers matching the bound port', () => {
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `LOCALHOST:${port}`, `[::1]:${port}`]) {
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host },
          port,
        }),
      ).toEqual({ ok: true });
    }
  });

  it('allows port 80 loopback hosts with or without explicit :80', () => {
    for (const host of ['127.0.0.1', 'localhost', '[::1]', '127.0.0.1:80', 'localhost:80']) {
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host, origin: 'http://127.0.0.1' },
          port: 80,
        }),
      ).toEqual({ ok: true });
    }
  });

  it.each([
    ['missing Host', undefined],
    ['empty Host', ''],
    ['DNS rebinding domain', `evil.com:${port}`],
    ['localhost subdomain spoof', `localhost.evil.com:${port}`],
    ['IP prefix spoof', `127.0.0.1.evil.com:${port}`],
    ['wrong port on loopback', '127.0.0.1:9999'],
    ['missing port when non-80', '127.0.0.1'],
    ['wildcard bind address', `0.0.0.0:${port}`],
    ['userinfo spoof in host', `127.0.0.1:${port}@evil.com`],
  ])('rejects invalid Host header (%s)', (_label, host) => {
    const result = validateLoopbackRequest({
      method: 'GET',
      url: '/api/state',
      headers: host === undefined ? {} : { host },
      port,
    });
    expect(result.ok).toBe(false);
  });

  it('allows matching loopback Origins and absent Origin for non-browser callers', () => {
    for (const origin of [
      undefined,
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
      `http://[::1]:${port}`,
    ]) {
      expect(
        validateLoopbackRequest({
          method: 'POST',
          url: '/api/replay',
          headers: {
            host: `127.0.0.1:${port}`,
            ...(origin !== undefined ? { origin } : {}),
          },
          port,
        }),
      ).toEqual({ ok: true });
    }
  });

  it.each([
    ['foreign https origin', 'https://evil.example'],
    ['foreign http origin with same port', `http://evil.example:${port}`],
    ['opaque null origin', 'null'],
    ['empty origin', ''],
    ['loopback wrong port', 'http://127.0.0.1:9999'],
    ['wrong scheme https on loopback', `https://127.0.0.1:${port}`],
    ['trailing slash on origin', `http://127.0.0.1:${port}/`],
    ['comma-concatenated duplicate origins', `http://127.0.0.1:${port}, https://evil.example`],
  ])('rejects foreign or malformed Origin header (%s)', (_label, origin) => {
    const result = validateLoopbackRequest({
      method: 'POST',
      url: '/api/replay',
      headers: { host: `127.0.0.1:${port}`, origin },
      port,
    });
    expect(result.ok).toBe(false);
  });

  it('enforces Sec-Fetch-Site on API, mutating, and WebSocket requests', () => {
    expect(
      validateLoopbackRequest({
        method: 'POST',
        url: '/api/replay',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'cross-site' },
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'POST',
        url: '/api/replay',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'same-site' },
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/export',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'cross-site' },
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/ws',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'cross-site' },
        port,
        isWebSocket: true,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'POST',
        url: '/api/replay',
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          'sec-fetch-site': 'same-origin',
        },
        port,
      }).ok,
    ).toBe(true);

    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/health',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'none' },
        port,
      }).ok,
    ).toBe(true);

    // Strict allowlist on GET /api/* rejects same-site and unknown Sec-Fetch-Site values
    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/state',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'same-site' },
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/state',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'unknown' },
        port,
      }).ok,
    ).toBe(false);
  });

  it('rejects non-origin-form URLs (absolute-form / protocol-relative) on url and rawUrl', () => {
    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: `http://127.0.0.1:${port}/api/state`,
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'cross-site' },
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/state',
        rawUrl: `http://127.0.0.1:${port}/api/state`,
        headers: { host: `127.0.0.1:${port}` },
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '//api/state',
        headers: { host: `127.0.0.1:${port}` },
        port,
      }).ok,
    ).toBe(false);
  });

  it('rejects duplicate Host, Origin, or Sec-Fetch-Site headers in rawHeaders', () => {
    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/state',
        headers: { host: `127.0.0.1:${port}` },
        rawHeaders: ['Host', `127.0.0.1:${port}`, 'host', `127.0.0.1:${port}`],
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'POST',
        url: '/api/replay',
        headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` },
        rawHeaders: [
          'Host',
          `127.0.0.1:${port}`,
          'Origin',
          `http://127.0.0.1:${port}`,
          'Origin',
          'https://evil.example',
        ],
        port,
      }).ok,
    ).toBe(false);

    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/state',
        headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin' },
        rawHeaders: [
          'Host',
          `127.0.0.1:${port}`,
          'Sec-Fetch-Site',
          'same-origin',
          'sec-fetch-site',
          'cross-site',
        ],
        port,
      }).ok,
    ).toBe(false);
  });

  it('supports explicit custom --host binds and wildcard binds while blocking DNS rebinding', () => {
    // Explicit non-loopback IPv4 bind
    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/health',
        headers: { host: `192.168.1.10:${port}`, origin: `http://192.168.1.10:${port}` },
        port,
        bindHost: '192.168.1.10',
      }).ok,
    ).toBe(true);
    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/health',
        headers: { host: `192.168.1.99:${port}` },
        port,
        bindHost: '192.168.1.10',
      }).ok,
    ).toBe(false);
    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/health',
        headers: { host: `evil.com:${port}` },
        port,
        bindHost: '192.168.1.10',
      }).ok,
    ).toBe(false);

    // Explicit IPv6 bind
    expect(
      validateLoopbackRequest({
        method: 'GET',
        url: '/api/health',
        headers: { host: `[fd00::1]:${port}`, origin: `http://[fd00::1]:${port}` },
        port,
        bindHost: 'fd00::1',
      }).ok,
    ).toBe(true);

    // Wildcard bind (0.0.0.0 / ::) allows numeric IP literals on exact port, rejects DNS-rebinding domains
    for (const wildcard of ['0.0.0.0', '::']) {
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host: `192.168.1.10:${port}`, origin: `http://192.168.1.10:${port}` },
          port,
          bindHost: wildcard,
        }).ok,
      ).toBe(true);
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host: `[fd00::2]:${port}`, origin: `http://[fd00::2]:${port}` },
          port,
          bindHost: wildcard,
        }).ok,
      ).toBe(true);
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host: `evil.com:${port}` },
          port,
          bindHost: wildcard,
        }).ok,
      ).toBe(false);
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host: `192.168.1.10.nip.io:${port}` },
          port,
          bindHost: wildcard,
        }).ok,
      ).toBe(false);
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host: `192.168.1.10:${port}`, origin: `http://evil.com:${port}` },
          port,
          bindHost: wildcard,
        }).ok,
      ).toBe(false);
      expect(
        validateLoopbackRequest({
          method: 'GET',
          url: '/api/health',
          headers: { host: '192.168.1.10:9999' },
          port,
          bindHost: wildcard,
        }).ok,
      ).toBe(false);
    }

    expect(formatHostForUrl('0.0.0.0')).toBe('127.0.0.1');
    expect(formatHostForUrl('::')).toBe('[::1]');
    expect(formatHostForUrl('::1')).toBe('[::1]');
    expect(formatHostForUrl('fd00::1')).toBe('[fd00::1]');
    expect(formatHostForUrl('127.0.0.2')).toBe('127.0.0.2');
  });
});

describe('Vite dev proxy compatibility with strict loopback Origin/Host guards', () => {
  it('configures changeOrigin and rewrites Origin header to http://127.0.0.1:4820 for /api and /ws', () => {
    const proxy = viteConfig.server?.proxy;
    expect(proxy).toBeDefined();

    const apiRule = proxy?.['/api'];
    const wsRule = proxy?.['/ws'];
    expect(typeof apiRule).toBe('object');
    expect(typeof wsRule).toBe('object');

    if (typeof apiRule === 'object' && apiRule !== null) {
      expect(apiRule.changeOrigin).toBe(true);
      expect(typeof apiRule.configure).toBe('function');
      const emitter = new EventEmitter();
      apiRule.configure?.(emitter as any, apiRule);

      const headers = new Map<string, string>([['origin', 'http://localhost:5173']]);
      const mockProxyReq = {
        getHeader: (k: string) => headers.get(k.toLowerCase()),
        setHeader: (k: string, v: string) => headers.set(k.toLowerCase(), v),
      };
      emitter.emit('proxyReq', mockProxyReq);
      expect(headers.get('origin')).toBe('http://127.0.0.1:4820');
    }

    if (typeof wsRule === 'object' && wsRule !== null) {
      expect(wsRule.changeOrigin).toBe(true);
      expect(wsRule.ws).toBe(true);
      expect(typeof wsRule.configure).toBe('function');
      const emitter = new EventEmitter();
      wsRule.configure?.(emitter as any, wsRule);

      const headers = new Map<string, string>([['origin', 'http://localhost:5173']]);
      const mockProxyReq = {
        getHeader: (k: string) => headers.get(k.toLowerCase()),
        setHeader: (k: string, v: string) => headers.set(k.toLowerCase(), v),
      };
      emitter.emit('proxyReqWs', mockProxyReq);
      expect(headers.get('origin')).toBe('http://127.0.0.1:4820');
    }
  });
});
