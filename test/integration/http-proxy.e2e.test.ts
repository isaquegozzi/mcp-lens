import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReplayController } from '../../src/core/replay.js';
import { TraceStore } from '../../src/core/store.js';
import { HttpProxy } from '../../src/proxy/http-proxy.js';
import { REDACTED_VALUE } from '../../src/shared/redact.js';
import { startMockHttpMcpServer } from '../fixtures/mock-mcp-server.js';

describe('HttpProxy E2E (Streamable HTTP + SSE)', () => {
  let upstream: Awaited<ReturnType<typeof startMockHttpMcpServer>>;
  let store: TraceStore;
  let replayController: ReplayController;
  let proxy: HttpProxy;
  let proxyUrl: string;

  beforeAll(async () => {
    upstream = await startMockHttpMcpServer(0);
    store = new TraceStore({
      mode: 'http',
      target: upstream.url,
      redact: true,
    });
    replayController = new ReplayController();
    proxy = new HttpProxy({
      targetUrl: upstream.url,
      port: 0,
      store,
      replayController,
      redact: true,
    });
    const started = await proxy.start();
    proxyUrl = started.url;
  });

  afterAll(async () => {
    await proxy.stop();
    await upstream.close();
  });

  it('proxies Streamable HTTP JSON requests, redacts auth headers, and correlates exchanges', async () => {
    const initRes = await fetch(`${proxyUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer sk-secret-integration-token',
        'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', clientInfo: { name: 'cursor', version: '1.0' } },
      }),
    });

    expect(initRes.status).toBe(200);
    const sid = initRes.headers.get('mcp-session-id');
    expect(sid).toBe('mock-session-001');
    const initJson = (await initRes.json()) as any;
    expect(initJson.result.serverInfo.name).toBe('mock-analytics-mcp');

    const toolsRes = await fetch(`${proxyUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'mcp-session-id': sid!,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    expect(toolsRes.status).toBe(200);
    const toolsJson = (await toolsRes.json()) as any;
    expect(toolsJson.result.tools.length).toBeGreaterThanOrEqual(6);

    const snap = store.getSnapshot();
    const initEx = snap.exchanges.find((e) => e.method === 'initialize');
    expect(initEx?.httpMeta?.requestHeaders?.authorization).toBe(`Bearer ${REDACTED_VALUE}`);
    expect(initEx?.httpMeta?.sessionId).toBe('mock-session-001');
    expect(snap.toolSchemas.length).toBeGreaterThanOrEqual(6);
  });

  it('streams Streamable HTTP SSE responses without buffering and captures progress notifications + final reply', async () => {
    const res = await fetch(`${proxyUrl}/mcp?stream=1`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: { name: 'search_docs', arguments: { query: 'sse stream', stream: true } },
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const body = await res.text();
    expect(body).toContain('notifications/progress');
    expect(body).toContain('Streamable HTTP Transport');

    const snap = store.getSnapshot();
    expect(snap.exchanges.some((e) => e.method === 'notifications/progress')).toBe(true);
    const callEx = snap.exchanges.find((e) => e.rpcId === 99);
    expect(callEx?.status).toBe('ok');
    expect(callEx?.httpMeta?.isSse).toBe(true);
  });

  it('rewrites legacy HTTP+SSE endpoint event back to local proxy origin', async () => {
    const ac = new AbortController();
    const res = await fetch(`${proxyUrl}/sse`, { signal: ac.signal });
    expect(res.status).toBe(200);

    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    ac.abort();

    expect(text).toContain('event: endpoint');
    expect(text).toContain(`${proxyUrl}/messages?sessionId=mock-session-001`);
    expect(text).not.toContain(upstream.origin);
  });

  it('replays calls directly against upstream HTTP server and forwards DELETE teardown', async () => {
    const replay = await replayController.replay({
      method: 'tools/call',
      params: { name: 'get_service_health', arguments: { service: 'payments-api' } },
    });
    expect(replay.ok).toBe(true);
    expect(replay.exchange?.origin).toBe('replay');
    expect(replay.exchange?.status).toBe('ok');
    expect(JSON.stringify(replay.exchange?.response)).toContain('payments-api');

    const delRes = await fetch(`${proxyUrl}/mcp`, { method: 'DELETE' });
    expect(delRes.status).toBe(204);
  });
});
