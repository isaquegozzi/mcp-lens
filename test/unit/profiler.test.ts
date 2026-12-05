import { describe, expect, it } from 'vitest';
import { TraceStore } from '../../src/core/store.js';

describe('Context Bloat Profiler & TraceStore', () => {
  it('profiles tools/list schemas and triggers context bloat alerts', () => {
    const store = new TraceStore({
      mode: 'stdio',
      target: 'node mock.js',
      thresholds: {
        toolSchemaWarning: 60,
        toolSchemaCritical: 120,
        totalSchemaWarning: 100,
        totalSchemaCritical: 250,
        responseTokensWarning: 80,
        responseTokensCritical: 200,
      },
    });

    store.ingestMessage(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { direction: 'client->server' },
    );
    store.ingestMessage(
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          tools: [
            {
              name: 'ping_tool',
              description: 'Simple health ping.',
              inputSchema: { type: 'object', properties: {} },
            },
            {
              name: 'giant_enterprise_query',
              description:
                'Executes an overly documented enterprise query with exhaustive rules, edge cases, examples, and verbose prose '.repeat(
                  12,
                ),
              inputSchema: {
                type: 'object',
                properties: {
                  query: { type: 'string', description: 'SQL query text to execute safely' },
                  format: { type: 'string', enum: ['json', 'csv', 'table', 'markdown'] },
                  includeMetadata: { type: 'boolean' },
                },
              },
            },
          ],
        },
      },
      { direction: 'server->client' },
    );

    // Bloated response
    store.ingestMessage(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'giant_enterprise_query', arguments: {} } },
      { direction: 'client->server' },
    );
    store.ingestMessage(
      {
        jsonrpc: '2.0',
        id: 2,
        result: {
          content: [{ type: 'text', text: 'Row payload data with verbose fields '.repeat(60) }],
        },
      },
      { direction: 'server->client' },
    );

    const snapshot = store.getSnapshot();
    expect(snapshot.toolSchemas).toHaveLength(2);
    expect(snapshot.toolSchemas[0]?.name).toBe('giant_enterprise_query');
    expect(snapshot.toolSchemas[0]?.severity).toBe('critical');
    expect(snapshot.alerts.some((a) => a.code === 'TOOL_SCHEMA_BLOAT')).toBe(true);
    expect(snapshot.alerts.some((a) => a.code === 'TOTAL_SCHEMA_OVERHEAD')).toBe(true);
    expect(snapshot.alerts.some((a) => a.code === 'RESPONSE_PAYLOAD_BLOAT')).toBe(true);
    expect(snapshot.metrics.schemaTokens).toBeGreaterThan(120);
    expect(snapshot.metrics.cumulativeContextTokens).toBeGreaterThan(snapshot.metrics.schemaTokens);
  });

  it('exports and imports mcp-lens-trace-v1 cleanly', () => {
    const store = new TraceStore({ mode: 'stdio', target: 'node mock.js' });
    store.ingestMessage(
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { direction: 'client->server' },
    );
    store.ingestMessage(
      { jsonrpc: '2.0', id: 1, result: {} },
      { direction: 'server->client' },
    );
    store.addLog('stderr', 'warn', 'Server cache cold');

    const exported = store.exportTrace();
    expect(exported.format).toBe('mcp-lens-trace-v1');

    const targetStore = new TraceStore({ mode: 'inspect', target: 'trace.json' });
    const imported = targetStore.importTrace(exported);
    expect(imported.exchanges).toHaveLength(1);
    expect(imported.logs).toHaveLength(1);
    expect(imported.meta.mode).toBe('inspect');
  });
});
