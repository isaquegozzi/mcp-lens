import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReplayController } from '../../src/core/replay.js';
import { TraceStore } from '../../src/core/store.js';
import { HttpProxy } from '../../src/proxy/http-proxy.js';
import { DashboardServer } from '../../src/server/dashboard-server.js';
import type { SessionSnapshot, TraceExportV1, WsServerEvent } from '../../src/shared/types.js';
import { startMockHttpMcpServer } from '../fixtures/mock-mcp-server.js';

describe('DashboardServer REST API, WebSocket & Port Fallback', () => {
  let upstream: Awaited<ReturnType<typeof startMockHttpMcpServer>>;
  let store: TraceStore;
  let replayController: ReplayController;
  let proxy: HttpProxy;
  let dashboard: DashboardServer;
  let uiUrl: string;
  let proxyUrl: string;

  beforeAll(async () => {
    upstream = await startMockHttpMcpServer(0);
    store = new TraceStore({ mode: 'http', target: upstream.url });
    replayController = new ReplayController();
    proxy = new HttpProxy({
      targetUrl: upstream.url,
      port: 0,
      store,
      replayController,
    });
    proxyUrl = (await proxy.start()).url;

    dashboard = new DashboardServer({
      store,
      replayController,
      port: 0,
    });
    uiUrl = (await dashboard.start()).url;
  });

  afterAll(async () => {
    await dashboard.stop();
    await proxy.stop();
    await upstream.close();
  });

  it('streams initial snapshot and live exchange updates over WebSocket', async () => {
    const wsUrl = uiUrl.replace(/^http:/, 'ws:') + '/ws';
    const received: WsServerEvent[] = [];

    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', (e) => reject(e), { once: true });
    });

    const waitForEvent = (predicate: (ev: WsServerEvent) => boolean): Promise<WsServerEvent> =>
      new Promise((resolve, reject) => {
        const existing = received.find(predicate);
        if (existing) {
          resolve(existing);
          return;
        }
        const timer = setTimeout(() => reject(new Error('WS event timeout')), 5000);
        const onMsg = (ev: MessageEvent) => {
          const parsed = JSON.parse(String(ev.data)) as WsServerEvent;
          received.push(parsed);
          if (predicate(parsed)) {
            clearTimeout(timer);
            ws.removeEventListener('message', onMsg);
            resolve(parsed);
          }
        };
        ws.addEventListener('message', onMsg);
      });

    const snapshotEvent = await waitForEvent((e) => e.type === 'snapshot');
    expect(snapshotEvent.type).toBe('snapshot');

    const exchangeEventPromise = waitForEvent(
      (e) => e.type === 'exchange:upsert' && e.payload.method === 'ping' && e.payload.status === 'ok',
    );

    await fetch(`${proxyUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'ping' }),
    });

    const exchangeEvent = await exchangeEventPromise;
    expect(exchangeEvent.type).toBe('exchange:upsert');
    ws.close();
  });

  it('supports REST replay, threshold patching, and full export -> clear -> import round-trip', async () => {
    const health = (await (await fetch(`${uiUrl}/api/health`)).json()) as any;
    expect(health.ok).toBe(true);
    expect(health.canReplay).toBe(true);

    // Replay over REST API
    const replayRes = await fetch(`${uiUrl}/api/replay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'tools/call',
        params: { name: 'search_docs', arguments: { query: 'api-replay' } },
      }),
    });
    expect(replayRes.status).toBe(200);
    const replayJson = (await replayRes.json()) as any;
    expect(replayJson.ok).toBe(true);
    expect(replayJson.exchange.origin).toBe('replay');

    // Update thresholds
    const patchRes = await fetch(`${uiUrl}/api/thresholds`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contextWindowBudget: 128000 }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as any;
    expect(patchJson.thresholds.contextWindowBudget).toBe(128000);

    // Export JSON trace
    const exported = (await (await fetch(`${uiUrl}/api/export`)).json()) as TraceExportV1;
    expect(exported.format).toBe('mcp-lens-trace-v1');
    const exportedCount = exported.snapshot.exchanges.length;
    expect(exportedCount).toBeGreaterThanOrEqual(2);

    // Clear session
    const clearRes = (await (await fetch(`${uiUrl}/api/clear`, { method: 'POST' })).json()) as {
      ok: boolean;
      snapshot: SessionSnapshot;
    };
    expect(clearRes.ok).toBe(true);
    expect(clearRes.snapshot.exchanges).toHaveLength(0);

    // Import exported trace back
    const importRes = await fetch(`${uiUrl}/api/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(exported),
    });
    expect(importRes.status).toBe(200);
    const importJson = (await importRes.json()) as { ok: boolean; snapshot: SessionSnapshot };
    expect(importJson.ok).toBe(true);
    expect(importJson.snapshot.exchanges).toHaveLength(exportedCount);
  });

  it('auto-increments dashboard port cleanly when default port is already bound', async () => {
    const storeA = new TraceStore({ mode: 'inspect', target: 'a.json' });
    const storeB = new TraceStore({ mode: 'inspect', target: 'b.json' });
    const dashA = new DashboardServer({ store: storeA, replayController: new ReplayController(), port: 0 });
    const startedA = await dashA.start();

    const dashB = new DashboardServer({
      store: storeB,
      replayController: new ReplayController(),
      port: startedA.port,
    });
    const startedB = await dashB.start();

    try {
      expect(startedB.port).toBeGreaterThan(startedA.port);
    } finally {
      await dashB.stop();
      await dashA.stop();
    }
  });
});
