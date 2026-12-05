import { PassThrough } from 'node:stream';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ReplayController } from '../../src/core/replay.js';
import { TraceStore } from '../../src/core/store.js';
import { StdioProxy } from '../../src/proxy/stdio-proxy.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const mockStdioScript = resolve(here, '../fixtures/mock-stdio-server.mjs');

function waitForLine(stream: PassThrough): Promise<string> {
  return new Promise((resolveLine, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for stdio proxy output line'));
    }, 5000);

    const onData = (chunk: Buffer | string) => {
      buf += chunk.toString();
      const idx = buf.indexOf('\n');
      if (idx !== -1) {
        const line = buf.slice(0, idx);
        cleanup();
        resolveLine(line);
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      stream.off('data', onData);
    };
    stream.on('data', onData);
  });
}

describe('StdioProxy E2E', () => {
  it('proxies stdio JSON-RPC cleanly, profiles bloat, captures stderr, and isolates replay responses', async () => {
    const store = new TraceStore({
      mode: 'stdio',
      target: `node ${mockStdioScript}`,
      thresholds: {
        toolSchemaWarning: 150,
        toolSchemaCritical: 300,
        responseTokensWarning: 1000,
        responseTokensCritical: 4000,
      },
    });
    const replayController = new ReplayController();

    const clientIn = new PassThrough();
    const clientOut = new PassThrough();
    const clientErr = new PassThrough();

    const allClientStdoutLines: string[] = [];
    clientOut.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
        allClientStdoutLines.push(line);
      }
    });

    const proxy = new StdioProxy({
      command: process.execPath,
      args: [mockStdioScript],
      store,
      replayController,
      input: clientIn,
      output: clientOut,
      errorOutput: clientErr,
    });

    const exitPromise = proxy.start();

    const rpcCall = async (req: Record<string, unknown>) => {
      const nextLinePromise = waitForLine(clientOut);
      clientIn.write(`${JSON.stringify(req)}\n`);
      return JSON.parse(await nextLinePromise);
    };

    try {
      const initRes = await rpcCall({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', clientInfo: { name: 'test-client', version: '1.0' } },
      });
      expect(initRes.result.serverInfo.name).toBe('mock-stdio-mcp');

      const toolsRes = await rpcCall({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      expect(toolsRes.result.tools).toHaveLength(4);

      const bloatRes = await rpcCall({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'dump_analytics_report', arguments: { dataset: 'prod.events', rows: 120 } },
      });
      expect(bloatRes.result.content[0].type).toBe('text');

      const imgRes = await rpcCall({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'render_chart_screenshot', arguments: { metric: 'cpu' } },
      });
      expect(imgRes.result.content[0].type).toBe('image');

      const errRes = await rpcCall({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'run_sql_query', arguments: { sql: 'DROP TABLE users' } },
      });
      expect(errRes.result.isError).toBe(true);

      const stdoutCountBeforeReplay = allClientStdoutLines.length;
      expect(stdoutCountBeforeReplay).toBe(5);

      // Replay through ReplayController: must succeed AND never write to clientOut!
      const replayRes = await replayController.replay({
        method: 'tools/call',
        params: { name: 'search_docs', arguments: { query: 'isolated-replay' } },
      });
      expect(replayRes.ok).toBe(true);
      expect(replayRes.exchange?.origin).toBe('replay');
      expect(replayRes.exchange?.status).toBe('ok');
      expect(JSON.stringify(replayRes.exchange?.response)).toContain('isolated-replay');

      // Crucial guarantee: client stdout received ZERO bytes from the replay
      expect(allClientStdoutLines.length).toBe(stdoutCountBeforeReplay);
      for (const rawLine of allClientStdoutLines) {
        expect(() => JSON.parse(rawLine)).not.toThrow();
        expect(rawLine).not.toContain('__mcplens_replay_');
      }

      const snap = store.getSnapshot();
      expect(snap.meta.clientInfo?.name).toBe('test-client');
      expect(snap.meta.serverInfo?.name).toBe('mock-stdio-mcp');
      expect(snap.toolSchemas[0]?.name).toBe('dump_analytics_report');
      expect(snap.alerts.some((a) => a.code === 'TOOL_SCHEMA_BLOAT')).toBe(true);
      expect(snap.alerts.some((a) => a.code === 'RESPONSE_PAYLOAD_BLOAT')).toBe(true);
      expect(snap.alerts.some((a) => a.code === 'BASE64_BLOB_IN_CONTEXT')).toBe(true);
      expect(snap.logs.some((l) => l.source === 'stderr' && l.message.includes('started'))).toBe(true);
      expect(snap.logs.some((l) => l.source === 'stderr' && l.level === 'error')).toBe(true);
    } finally {
      clientIn.end();
      await proxy.stop();
      await exitPromise;
    }
  });
});
