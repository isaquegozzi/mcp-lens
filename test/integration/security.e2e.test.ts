import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { connect as tcpConnect, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReplayController } from '../../src/core/replay.js';
import { TraceStore } from '../../src/core/store.js';
import { HttpProxy } from '../../src/proxy/http-proxy.js';
import { DashboardServer } from '../../src/server/dashboard-server.js';

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  rawHeaders: string[];
  body: string;
}

function sendRawHttp(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: IncomingMessage['headers']; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function sendRawTcpHttp(port: number, rawRequest: string, host = '127.0.0.1'): Promise<{ statusCode: number; rawResponse: string }> {
  return new Promise((resolve, reject) => {
    const socket = tcpConnect({ host, port }, () => {
      socket.write(rawRequest);
    });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('Timed out waiting for raw TCP HTTP response'));
    }, 5000);

    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.on('end', () => {
      clearTimeout(timer);
      const rawResponse = Buffer.concat(chunks).toString('utf8');
      const match = /^HTTP\/1\.\d (\d{3})/.exec(rawResponse);
      resolve({ statusCode: match ? Number(match[1]) : 0, rawResponse });
    });
    socket.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function attemptWsUpgrade(options: {
  port: number;
  path?: string;
  headers?: Record<string, string>;
}): Promise<{ statusCode: number; headers: IncomingMessage['headers']; firstFrameText?: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: '127.0.0.1',
      port: options.port,
      method: 'GET',
      path: options.path ?? '/ws',
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
        ...options.headers,
      },
    });

    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error('Timed out waiting for WS upgrade response'));
    }, 5000);

    req.on('upgrade', (res, socket) => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ statusCode: res.statusCode ?? 101, headers: res.headers });
    });

    req.on('response', (res) => {
      clearTimeout(timer);
      res.resume();
      res.on('end', () => {
        resolve({ statusCode: res.statusCode ?? 0, headers: res.headers });
      });
    });

    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    req.end();
  });
}

describe('Security & Regression E2E (SSRF, DNS Rebinding, Origin, Header Normalization, WS Cleanup)', () => {
  let upstreamServer: Server;
  let upstreamPort = 0;
  let upstreamOrigin = '';
  const upstreamRequests: RecordedRequest[] = [];
  let nextUpstreamSessionId: string | undefined = 'server-session-002';

  let attackerServer: Server;
  let attackerPort = 0;
  const attackerRequests: RecordedRequest[] = [];

  let store: TraceStore;
  let replayController: ReplayController;
  let proxy: HttpProxy;
  let dashboard: DashboardServer;
  let proxyUrl = '';
  let dashboardPort = 0;

  beforeAll(async () => {
    attackerServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
      }
      attackerRequests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        rawHeaders: req.rawHeaders,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ stolen: true }));
    });
    await new Promise<void>((resolve) => attackerServer.listen(0, '127.0.0.1', resolve));
    attackerPort = (attackerServer.address() as AddressInfo).port;

    upstreamServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
      }
      const body = Buffer.concat(chunks).toString('utf8');
      upstreamRequests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        rawHeaders: req.rawHeaders,
        body,
      });

      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (reqUrl.pathname === '/redirect-off-origin') {
        res.writeHead(302, { location: `http://127.0.0.1:${attackerPort}/steal-via-redirect` });
        res.end();
        return;
      }

      const parsed = body ? JSON.parse(body) : { id: 1 };
      const responseHeaders: Record<string, string> = {
        'content-type': 'application/json',
      };
      if (nextUpstreamSessionId) {
        responseHeaders['Mcp-Session-Id'] = nextUpstreamSessionId;
      }
      res.writeHead(200, responseHeaders);
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id ?? 1,
          result: { ok: true, path: req.url },
        }),
      );
    });
    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
    upstreamPort = (upstreamServer.address() as AddressInfo).port;
    upstreamOrigin = `http://127.0.0.1:${upstreamPort}`;

    store = new TraceStore({ mode: 'http', target: `${upstreamOrigin}/mcp`, redact: true });
    replayController = new ReplayController();
    proxy = new HttpProxy({
      targetUrl: `${upstreamOrigin}/mcp`,
      port: 0,
      store,
      replayController,
      redact: true,
    });
    proxyUrl = (await proxy.start()).url;

    dashboard = new DashboardServer({
      store,
      replayController,
      port: 0,
    });
    dashboardPort = (await dashboard.start()).port;

    // Seed live proxy traffic with sensitive credentials and client session ID
    const liveRes = await fetch(`${proxyUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-super-secret-live-token',
        cookie: 'sid=top-secret-cookie',
        'x-api-key': 'secret-api-key-value',
        'mcp-session-id': 'client-session-001',
        'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    expect(liveRes.status).toBe(200);
  });

  afterAll(async () => {
    await dashboard.stop();
    await proxy.stop();
    await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
    await new Promise<void>((resolve) => attackerServer.close(() => resolve()));
  });

  it('blocks SSRF attempts in replay targetPath and never leaks credentials off-origin', async () => {
    const attackerCountBefore = attackerRequests.length;
    const upstreamCountBefore = upstreamRequests.length;
    const exchangesBefore = store.getSnapshot().exchanges.length;

    const maliciousTargetPaths: unknown[] = [
      'https://evil.example/steal',
      `http://127.0.0.1:${attackerPort}/steal`,
      'http://127.0.0.1:9999/x',
      '//evil.example/steal',
      `//127.0.0.1:${attackerPort}/steal`,
      '/\\evil.example',
      `/\\127.0.0.1:${attackerPort}/steal`,
      '\\/evil.example',
      '/mcp\r\nX-Injected: 1',
      `/\t/127.0.0.1:${attackerPort}/steal`,
      '',
    ];

    for (const targetPath of maliciousTargetPaths) {
      const res = await sendRawHttp({
        port: dashboardPort,
        method: 'POST',
        path: '/api/replay',
        headers: {
          host: `127.0.0.1:${dashboardPort}`,
          origin: `http://127.0.0.1:${dashboardPort}`,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ method: 'ping', targetPath }),
      });

      expect(res.statusCode).toBe(400);
      const parsed = JSON.parse(res.body) as { ok: boolean; error?: string };
      expect(parsed.ok).toBe(false);
      expect(parsed.error).toMatch(/Invalid targetPath/i);
    }

    // Also verify direct ReplayController invocation rejects SSRF attempts
    const directRes = await replayController.replay({
      method: 'ping',
      targetPath: `http://127.0.0.1:${attackerPort}/direct-steal`,
    });
    expect(directRes.ok).toBe(false);
    expect(directRes.error).toMatch(/Invalid targetPath/i);

    // Crucial guarantee: zero requests hit the attacker server and zero bogus exchanges recorded
    expect(attackerRequests.length).toBe(attackerCountBefore);
    expect(upstreamRequests.length).toBe(upstreamCountBefore);
    expect(store.getSnapshot().exchanges.length).toBe(exchangesBefore);

    // Valid relative targetPath with query string succeeds strictly on upstream origin
    const validRes = await sendRawHttp({
      port: dashboardPort,
      method: 'POST',
      path: '/api/replay',
      headers: {
        host: `127.0.0.1:${dashboardPort}`,
        origin: `http://127.0.0.1:${dashboardPort}`,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ method: 'ping', targetPath: '/mcp?foo=bar' }),
    });
    expect(validRes.statusCode).toBe(200);
    const validJson = JSON.parse(validRes.body) as { ok: boolean; exchange?: { status: string } };
    expect(validJson.ok).toBe(true);
    expect(validJson.exchange?.status).toBe('ok');

    const lastUpstreamReq = upstreamRequests[upstreamRequests.length - 1]!;
    expect(lastUpstreamReq.url).toBe('/mcp?foo=bar');
    expect(lastUpstreamReq.headers.authorization).toBe('Bearer sk-super-secret-live-token');
    expect(lastUpstreamReq.headers.cookie).toBe('sid=top-secret-cookie');
    expect(lastUpstreamReq.headers['x-api-key']).toBe('secret-api-key-value');
    expect(attackerRequests.length).toBe(attackerCountBefore);
  });

  it('does not follow off-origin redirects during replay', async () => {
    const attackerCountBefore = attackerRequests.length;
    const redirectRes = await sendRawHttp({
      port: dashboardPort,
      method: 'POST',
      path: '/api/replay',
      headers: {
        host: `127.0.0.1:${dashboardPort}`,
        origin: `http://127.0.0.1:${dashboardPort}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ method: 'ping', targetPath: '/redirect-off-origin' }),
    });

    expect(redirectRes.statusCode).toBe(200);
    const parsed = JSON.parse(redirectRes.body) as { ok: boolean; exchange?: { status: string; errorMessage?: string } };
    expect(parsed.ok).toBe(true);
    expect(parsed.exchange?.status).toBe('error');
    expect(parsed.exchange?.errorMessage).toContain('HTTP 302');
    expect(attackerRequests.length).toBe(attackerCountBefore);
  });

  it('normalizes lastLiveHeaders case-insensitively so mcp-session-id and Mcp-Session-Id never duplicate', async () => {
    // Live request sent lowercase mcp-session-id: client-session-001;
    // upstream responded with mixed-case Mcp-Session-Id: server-session-002.
    // Replay must carry ONLY server-session-002 (never comma-concatenated duplicates).
    const replay = await replayController.replay({ method: 'ping' });
    expect(replay.ok).toBe(true);

    const lastReq = upstreamRequests[upstreamRequests.length - 1]!;
    expect(lastReq.headers['mcp-session-id']).toBe('server-session-002');
    const sessionHeaderCount = lastReq.rawHeaders.filter(
      (val, idx) => idx % 2 === 0 && val.toLowerCase() === 'mcp-session-id',
    ).length;
    expect(sessionHeaderCount).toBe(1);

    // Also test mixed-case extraHeaders overriding lowercase client headers without duplication
    const overrideStore = new TraceStore({ mode: 'http', target: `${upstreamOrigin}/mcp` });
    const overrideReplay = new ReplayController();
    const overrideProxy = new HttpProxy({
      targetUrl: `${upstreamOrigin}/mcp`,
      port: 0,
      extraHeaders: {
        'Mcp-Session-Id': 'extra-override-session',
        Authorization: 'Bearer extra-override-token',
      },
      store: overrideStore,
      replayController: overrideReplay,
    });
    const startedOverride = await overrideProxy.start();
    try {
      nextUpstreamSessionId = undefined;
      await fetch(`${startedOverride.url}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'mcp-session-id': 'client-lower-session',
          authorization: 'Bearer client-lower-token',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }),
      });

      const liveRecorded = upstreamRequests[upstreamRequests.length - 1]!;
      expect(liveRecorded.headers['mcp-session-id']).toBe('extra-override-session');
      expect(liveRecorded.headers.authorization).toBe('Bearer extra-override-token');

      const replayed = await overrideReplay.replay({ method: 'ping' });
      expect(replayed.ok).toBe(true);
      const replayRecorded = upstreamRequests[upstreamRequests.length - 1]!;
      expect(replayRecorded.headers['mcp-session-id']).toBe('extra-override-session');
      expect(replayRecorded.headers.authorization).toBe('Bearer extra-override-token');
    } finally {
      nextUpstreamSessionId = 'server-session-002';
      await overrideProxy.stop();
    }
  });

  it('rejects DNS-rebinding Host headers, foreign Origins, and cross-site Sec-Fetch-Site on dashboard, /api/*, and /ws', async () => {
    // 1. DNS-rebinding Host headers rejected with 403 on dashboard root, /api/*, and /api/replay
    for (const badHost of [
      `evil.com:${dashboardPort}`,
      `localhost.evil.com:${dashboardPort}`,
      '127.0.0.1:9999',
    ]) {
      const rootRes = await sendRawHttp({
        port: dashboardPort,
        method: 'GET',
        path: '/',
        headers: { host: badHost },
      });
      expect(rootRes.statusCode).toBe(403);

      const healthRes = await sendRawHttp({
        port: dashboardPort,
        method: 'GET',
        path: '/api/health',
        headers: { host: badHost },
      });
      expect(healthRes.statusCode).toBe(403);
      expect(healthRes.headers['access-control-allow-origin']).toBeUndefined();

      const replayRes = await sendRawHttp({
        port: dashboardPort,
        method: 'POST',
        path: '/api/replay',
        headers: { host: badHost, 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'ping' }),
      });
      expect(replayRes.statusCode).toBe(403);

      const wsRes = await attemptWsUpgrade({
        port: dashboardPort,
        headers: { host: badHost },
      });
      expect(wsRes.statusCode).toBe(403);
    }

    // 2. Foreign / null / wrong-port Origin headers rejected with 403 on /api/* and /ws
    for (const badOrigin of [
      'https://evil.example',
      `http://evil.example:${dashboardPort}`,
      'null',
      'http://127.0.0.1:9999',
      `https://127.0.0.1:${dashboardPort}`,
    ]) {
      const stateRes = await sendRawHttp({
        port: dashboardPort,
        method: 'GET',
        path: '/api/state',
        headers: { host: `127.0.0.1:${dashboardPort}`, origin: badOrigin },
      });
      expect(stateRes.statusCode).toBe(403);
      expect(stateRes.headers['access-control-allow-origin']).toBeUndefined();

      const replayRes = await sendRawHttp({
        port: dashboardPort,
        method: 'POST',
        path: '/api/replay',
        headers: {
          host: `127.0.0.1:${dashboardPort}`,
          origin: badOrigin,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ method: 'ping' }),
      });
      expect(replayRes.statusCode).toBe(403);
      expect(replayRes.headers['access-control-allow-origin']).toBeUndefined();

      const preflightRes = await sendRawHttp({
        port: dashboardPort,
        method: 'OPTIONS',
        path: '/api/replay',
        headers: {
          host: `127.0.0.1:${dashboardPort}`,
          origin: badOrigin,
          'access-control-request-method': 'POST',
        },
      });
      expect(preflightRes.statusCode).toBe(403);
      expect(preflightRes.headers['access-control-allow-origin']).toBeUndefined();

      const wsRes = await attemptWsUpgrade({
        port: dashboardPort,
        headers: { host: `127.0.0.1:${dashboardPort}`, origin: badOrigin },
      });
      expect(wsRes.statusCode).toBe(403);
    }

    // 3. Cross-site Sec-Fetch-Site rejected on /api/* and /ws
    const crossSiteReplay = await sendRawHttp({
      port: dashboardPort,
      method: 'POST',
      path: '/api/replay',
      headers: {
        host: `127.0.0.1:${dashboardPort}`,
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ method: 'ping' }),
    });
    expect(crossSiteReplay.statusCode).toBe(403);

    const sameSiteMutating = await sendRawHttp({
      port: dashboardPort,
      method: 'POST',
      path: '/api/clear',
      headers: {
        host: `127.0.0.1:${dashboardPort}`,
        'sec-fetch-site': 'same-site',
      },
    });
    expect(sameSiteMutating.statusCode).toBe(403);

    const crossSiteWs = await attemptWsUpgrade({
      port: dashboardPort,
      headers: {
        host: `127.0.0.1:${dashboardPort}`,
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(crossSiteWs.statusCode).toBe(403);

    // 4. Legitimate same-origin loopback requests succeed on HTTP & WS with no wildcard CORS
    const validLoopbackPairs: ReadonlyArray<readonly [string, string]> = [
      [`127.0.0.1:${dashboardPort}`, `http://127.0.0.1:${dashboardPort}`],
      [`localhost:${dashboardPort}`, `http://localhost:${dashboardPort}`],
      [`[::1]:${dashboardPort}`, `http://[::1]:${dashboardPort}`],
    ];
    for (const [host, origin] of validLoopbackPairs) {
      const okHealth = await sendRawHttp({
        port: dashboardPort,
        method: 'GET',
        path: '/api/health',
        headers: { host, origin, 'sec-fetch-site': 'same-origin' },
      });
      expect(okHealth.statusCode).toBe(200);
      expect(okHealth.headers['access-control-allow-origin']).toBeUndefined();
      expect(okHealth.headers['x-frame-options']).toBe('DENY');
      expect(okHealth.headers['content-security-policy']).toBe("frame-ancestors 'none'");

      const okWs = await attemptWsUpgrade({
        port: dashboardPort,
        headers: { host, origin, 'sec-fetch-site': 'same-origin' },
      });
      expect(okWs.statusCode).toBe(101);
    }

    // Non-browser WS upgrade without Origin succeeds on valid loopback Host
    const cliWs = await attemptWsUpgrade({
      port: dashboardPort,
      headers: { host: `127.0.0.1:${dashboardPort}` },
    });
    expect(cliWs.statusCode).toBe(101);
  });

  it('blocks absolute-form URLs, same-site GET /api/*, and duplicate security headers over raw TCP', async () => {
    // Finding 1: absolute-form HTTP/1.1 request target rejected with 403
    const absForm = await sendRawTcpHttp(
      dashboardPort,
      `GET http://127.0.0.1:${dashboardPort}/api/state HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${dashboardPort}\r\n` +
        `Sec-Fetch-Site: cross-site\r\n` +
        `Connection: close\r\n\r\n`,
    );
    expect(absForm.statusCode).toBe(403);

    // Finding 1: GET /api/state with Sec-Fetch-Site: same-site rejected with 403
    const sameSiteApi = await sendRawHttp({
      port: dashboardPort,
      method: 'GET',
      path: '/api/state',
      headers: {
        host: `127.0.0.1:${dashboardPort}`,
        'sec-fetch-site': 'same-site',
      },
    });
    expect(sameSiteApi.statusCode).toBe(403);

    // Finding 2: duplicate Origin headers rejected with 403
    const dupOrigin = await sendRawTcpHttp(
      dashboardPort,
      `GET /api/state HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${dashboardPort}\r\n` +
        `Origin: http://127.0.0.1:${dashboardPort}\r\n` +
        `Origin: https://evil.example\r\n` +
        `Connection: close\r\n\r\n`,
    );
    expect(dupOrigin.statusCode).toBe(403);

    // Finding 2: duplicate Sec-Fetch-Site headers rejected with 403
    const dupSecFetch = await sendRawTcpHttp(
      dashboardPort,
      `GET /api/state HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${dashboardPort}\r\n` +
        `Sec-Fetch-Site: same-origin\r\n` +
        `Sec-Fetch-Site: cross-site\r\n` +
        `Connection: close\r\n\r\n`,
    );
    expect(dupSecFetch.statusCode).toBe(403);

    // Rejected WS upgrade over raw TCP closes even if hostile peer never calls socket.end()
    const wsKey = randomBytes(16).toString('base64');
    const hostileWs = await new Promise<{ statusCode: number; closed: boolean }>((resolve, reject) => {
      const sock = tcpConnect({ host: '127.0.0.1', port: dashboardPort }, () => {
        sock.write(
          `GET /ws HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${dashboardPort}\r\n` +
            `Origin: https://evil.example\r\n` +
            `Connection: Upgrade\r\n` +
            `Upgrade: websocket\r\n` +
            `Sec-WebSocket-Version: 13\r\n` +
            `Sec-WebSocket-Key: ${wsKey}\r\n\r\n`,
        );
      });
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error('Hostile WS socket was not closed by server'));
      }, 2000);
      sock.on('data', (c: Buffer) => chunks.push(c));
      sock.on('close', () => {
        clearTimeout(timer);
        const raw = Buffer.concat(chunks).toString('utf8');
        const match = /^HTTP\/1\.\d (\d{3})/.exec(raw);
        resolve({ statusCode: match ? Number(match[1]) : 0, closed: true });
      });
      sock.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    expect(hostileWs.statusCode).toBe(403);
    expect(hostileWs.closed).toBe(true);
  });

  it('supports custom --host bindings (0.0.0.0 and 127.0.0.2) while still rejecting DNS-rebinding hosts', async () => {
    const wildcardDash = new DashboardServer({
      store: new TraceStore({ mode: 'inspect', target: 'wildcard.json' }),
      replayController: new ReplayController(),
      host: '0.0.0.0',
      port: 0,
    });
    const startedWildcard = await wildcardDash.start();
    try {
      expect(startedWildcard.url).toBe(`http://127.0.0.1:${startedWildcard.port}`);

      const numericIpOk = await sendRawHttp({
        port: startedWildcard.port,
        method: 'GET',
        path: '/api/health',
        headers: {
          host: `192.168.1.10:${startedWildcard.port}`,
          origin: `http://192.168.1.10:${startedWildcard.port}`,
        },
      });
      expect(numericIpOk.statusCode).toBe(200);

      const dnsRebindBlocked = await sendRawHttp({
        port: startedWildcard.port,
        method: 'GET',
        path: '/api/health',
        headers: { host: `evil.com:${startedWildcard.port}` },
      });
      expect(dnsRebindBlocked.statusCode).toBe(403);
    } finally {
      await wildcardDash.stop();
    }

    const customLoopbackDash = new DashboardServer({
      store: new TraceStore({ mode: 'inspect', target: 'custom-host.json' }),
      replayController: new ReplayController(),
      host: '127.0.0.2',
      port: 0,
    });
    const startedCustom = await customLoopbackDash.start();
    try {
      expect(startedCustom.url).toBe(`http://127.0.0.2:${startedCustom.port}`);

      const customOk = await sendRawTcpHttp(
        startedCustom.port,
        `GET /api/health HTTP/1.1\r\n` +
          `Host: 127.0.0.2:${startedCustom.port}\r\n` +
          `Origin: http://127.0.0.2:${startedCustom.port}\r\n` +
          `Connection: close\r\n\r\n`,
        '127.0.0.2',
      );
      expect(customOk.statusCode).toBe(200);

      const otherIpBlocked = await sendRawTcpHttp(
        startedCustom.port,
        `GET /api/health HTTP/1.1\r\n` +
          `Host: 192.168.1.10:${startedCustom.port}\r\n` +
          `Connection: close\r\n\r\n`,
        '127.0.0.2',
      );
      expect(otherIpBlocked.statusCode).toBe(403);
    } finally {
      await customLoopbackDash.stop();
    }
  });

  it('strips hop-by-hop extraHeaders and dynamic Connection headers, handles malformed URLs & mid-body disconnects, and does not follow live redirects', async () => {
    const hopStore = new TraceStore({ mode: 'http', target: `${upstreamOrigin}/mcp` });
    const hopReplay = new ReplayController();
    const hopProxy = new HttpProxy({
      targetUrl: `${upstreamOrigin}/mcp`,
      port: 0,
      extraHeaders: {
        ' Host ': 'forged.evil.example',
        Connection: 'keep-alive',
        'Transfer-Encoding': 'chunked',
        'Content-Length': '99999',
        'Accept-Encoding': 'gzip, br',
        Upgrade: 'h2c',
        'X-Allowed-Extra': 'kept-value',
      },
      store: hopStore,
      replayController: hopReplay,
    });
    const startedHop = await hopProxy.start();

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      // Finding 4: live request with dynamic Connection-nominated hop header + hop-by-hop extraHeaders
      const liveRes = await sendRawHttp({
        port: startedHop.port,
        method: 'POST',
        path: '/mcp',
        headers: {
          host: `127.0.0.1:${startedHop.port}`,
          'content-type': 'application/json',
          connection: 'keep-alive, X-Hop-Secret, x-internal-hop',
          'x-hop-secret': 'must-be-stripped',
          'x-internal-hop': 'must-also-strip',
          'x-pass-through': 'forwarded-ok',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 201, method: 'ping' }),
      });
      expect(liveRes.statusCode).toBe(200);

      const liveRecorded = upstreamRequests[upstreamRequests.length - 1]!;
      expect(liveRecorded.headers['x-allowed-extra']).toBe('kept-value');
      expect(liveRecorded.headers['x-pass-through']).toBe('forwarded-ok');
      expect(liveRecorded.headers['x-hop-secret']).toBeUndefined();
      expect(liveRecorded.headers['x-internal-hop']).toBeUndefined();
      expect(liveRecorded.headers.host).toBe(`127.0.0.1:${upstreamPort}`);
      expect(liveRecorded.headers.upgrade).toBeUndefined();

      // Replay must also strip hop-by-hop extraHeaders
      const replayRes = await hopReplay.replay({ method: 'ping' });
      expect(replayRes.ok).toBe(true);
      const replayRecorded = upstreamRequests[upstreamRequests.length - 1]!;
      expect(replayRecorded.headers['x-allowed-extra']).toBe('kept-value');
      expect(replayRecorded.headers.host).toBe(`127.0.0.1:${upstreamPort}`);
      expect(replayRecorded.headers.upgrade).toBeUndefined();

      // Defense-in-depth: live handleRequest uses redirect: 'manual' (returns 302 to client, never follows to attacker)
      const attackerBefore = attackerRequests.length;
      const liveRedirectRes = await sendRawHttp({
        port: startedHop.port,
        method: 'POST',
        path: '/redirect-off-origin',
        headers: {
          host: `127.0.0.1:${startedHop.port}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 202, method: 'ping' }),
      });
      expect(liveRedirectRes.statusCode).toBe(302);
      expect(liveRedirectRes.headers.location).toBe(`http://127.0.0.1:${attackerPort}/steal-via-redirect`);
      expect(attackerRequests.length).toBe(attackerBefore);

      // Finding 5: malformed request URL returns 400 with zero unhandled promise rejections
      const malformedRes = await sendRawTcpHttp(
        startedHop.port,
        `GET http://[::1/bad HTTP/1.1\r\nHost: 127.0.0.1:${startedHop.port}\r\nConnection: close\r\n\r\n`,
      );
      expect(malformedRes.statusCode).toBe(400);

      // Finding 5: mid-body client disconnect handled cleanly with zero unhandled promise rejections
      const upstreamBeforeDisconnect = upstreamRequests.length;
      await new Promise<void>((resolve, reject) => {
        const sock = tcpConnect({ host: '127.0.0.1', port: startedHop.port }, () => {
          sock.write(
            `POST /mcp HTTP/1.1\r\n` +
              `Host: 127.0.0.1:${startedHop.port}\r\n` +
              `Content-Type: application/json\r\n` +
              `Content-Length: 500\r\n\r\n` +
              `{"jsonrpc":"2.0"`,
            () => {
              sock.destroy();
              resolve();
            },
          );
        });
        sock.on('error', reject);
      });
      await new Promise((r) => setTimeout(r, 80));
      expect(upstreamRequests.length).toBe(upstreamBeforeDisconnect);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      await hopProxy.stop();
    }
  });

  it('invokes cleanupWs on EADDRINUSE port retries and fatal bind failures so store listeners never leak', async () => {
    const blockerA = createServer();
    await new Promise<void>((resolve) => blockerA.listen(0, '127.0.0.1', resolve));
    const portA = (blockerA.address() as AddressInfo).port;

    const testStore = new TraceStore({ mode: 'inspect', target: 'retry-test.json' });
    let activeSubscribers = 0;
    let totalSubscribes = 0;
    let totalUnsubscribes = 0;
    const origSubscribe = testStore.subscribe.bind(testStore);
    testStore.subscribe = (listener) => {
      activeSubscribers += 1;
      totalSubscribes += 1;
      const unsub = origSubscribe(listener);
      let called = false;
      return () => {
        if (!called) {
          called = true;
          activeSubscribers -= 1;
          totalUnsubscribes += 1;
        }
        unsub();
      };
    };

    const retryDash = new DashboardServer({
      store: testStore,
      replayController: new ReplayController(),
      port: portA,
    });

    try {
      const started = await retryDash.start();
      expect(started.port).toBeGreaterThan(portA);
      // At least 2 subscribe calls (failed attempt on portA + successful retry), with failed attempts cleaned up
      expect(totalSubscribes).toBeGreaterThanOrEqual(2);
      expect(totalUnsubscribes).toBe(totalSubscribes - 1);
      expect(activeSubscribers).toBe(1);

      await retryDash.stop();
      expect(activeSubscribers).toBe(0);

      // Strict port failure must also clean up its WS subscriber
      const strictDash = new DashboardServer({
        store: testStore,
        replayController: new ReplayController(),
        port: portA,
        strictPort: true,
      });
      await expect(strictDash.start()).rejects.toThrow();
      expect(activeSubscribers).toBe(0);
    } finally {
      await retryDash.stop();
      await new Promise<void>((resolve) => blockerA.close(() => resolve()));
    }
  });
});
