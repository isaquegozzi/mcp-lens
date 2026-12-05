import { describe, expect, it } from 'vitest';
import { RpcCorrelator } from '../../src/core/correlator.js';
import { TokenEstimator } from '../../src/core/tokenizer.js';

describe('RpcCorrelator', () => {
  it('pairs requests and responses with latency and captures client/server info', () => {
    const correlator = new RpcCorrelator(new TokenEstimator('heuristic'));

    const reqRes = correlator.ingest(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          clientInfo: { name: 'claude-code', version: '1.0.0' },
        },
      },
      { direction: 'client->server' },
    );

    expect(reqRes?.isNew).toBe(true);
    expect(reqRes?.exchange.status).toBe('pending');
    expect(reqRes?.clientInfo?.name).toBe('claude-code');

    const respRes = correlator.ingest(
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-11-25',
          serverInfo: { name: 'mock-mcp', version: '0.1.0' },
        },
      },
      { direction: 'server->client' },
    );

    expect(respRes?.isNew).toBe(false);
    expect(respRes?.exchange.id).toBe(reqRes?.exchange.id);
    expect(respRes?.exchange.status).toBe('ok');
    expect(respRes?.exchange.latencyMs).toBeGreaterThanOrEqual(0);
    expect(respRes?.serverInfo?.name).toBe('mock-mcp');
  });

  it('marks JSON-RPC errors and MCP tool isError responses distinctly', () => {
    const correlator = new RpcCorrelator(new TokenEstimator('heuristic'));

    correlator.ingest(
      { jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'broken_tool' } },
      { direction: 'client->server' },
    );
    const rpcErr = correlator.ingest(
      { jsonrpc: '2.0', id: 'a', error: { code: -32601, message: 'Method not found' } },
      { direction: 'server->client' },
    );
    expect(rpcErr?.exchange.status).toBe('error');
    expect(rpcErr?.exchange.errorCode).toBe(-32601);

    correlator.ingest(
      { jsonrpc: '2.0', id: 'b', method: 'tools/call', params: { name: 'sql_query' } },
      { direction: 'client->server' },
    );
    const toolErr = correlator.ingest(
      {
        jsonrpc: '2.0',
        id: 'b',
        result: { isError: true, content: [{ type: 'text', text: 'Syntax error near FROM' }] },
      },
      { direction: 'server->client' },
    );
    expect(toolErr?.exchange.status).toBe('tool_error');
    expect(toolErr?.exchange.errorMessage).toContain('Syntax error');
  });

  it('keeps client->server and server->client IDs isolated', () => {
    const correlator = new RpcCorrelator(new TokenEstimator('heuristic'));

    const c2s = correlator.ingest(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { direction: 'client->server' },
    );
    const s2c = correlator.ingest(
      { jsonrpc: '2.0', id: 1, method: 'roots/list' },
      { direction: 'server->client' },
    );

    const s2cReply = correlator.ingest(
      { jsonrpc: '2.0', id: 1, result: { roots: [] } },
      { direction: 'client->server' },
    );
    expect(s2cReply?.exchange.id).toBe(s2c?.exchange.id);

    const c2sReply = correlator.ingest(
      { jsonrpc: '2.0', id: 1, result: { tools: [] } },
      { direction: 'server->client' },
    );
    expect(c2sReply?.exchange.id).toBe(c2s?.exchange.id);
  });
});
