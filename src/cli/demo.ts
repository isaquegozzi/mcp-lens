import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TraceStore } from '../core/store.js';

const DEMO_VERBOSE_DESC =
  'Queries the multi-region enterprise analytics warehouse with full lineage metadata, ' +
  'per-column statistical profiles, audit trails, compliance tags, historical comparison deltas, ' +
  'and automatic schema inference across all connected data marts. Always specify explicit filters, ' +
  'pagination cursors, time ranges, aggregation granularities, and output schemas to avoid full table scans. ' +
  'Supported dialects include ANSI SQL, BigQuery Legacy, Snowflake Extended, and DuckDB Vectorized. '.repeat(9);

const DEMO_TOOLS = [
  {
    name: 'search_docs',
    description: 'Search indexed project documentation and return concise matching snippets.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query terms' },
        limit: { type: 'number', description: 'Maximum results (1-10)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_service_health',
    description: 'Check real-time latency and error rate for an internal microservice.',
    inputSchema: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Service identifier' },
      },
      required: ['service'],
    },
  },
  {
    name: 'dump_analytics_report',
    description: DEMO_VERBOSE_DESC,
    inputSchema: {
      type: 'object',
      properties: {
        dataset: {
          type: 'string',
          description:
            'Fully qualified dataset identifier including workspace, tenant, environment, and schema version.',
        },
        dateRange: {
          type: 'object',
          description: 'Inclusive ISO-8601 start and end timestamps with optional timezone offset.',
          properties: {
            start: { type: 'string', description: 'Start timestamp in ISO-8601 format' },
            end: { type: 'string', description: 'End timestamp in ISO-8601 format' },
            timezone: { type: 'string', description: 'IANA timezone identifier' },
          },
        },
        includeRawRows: {
          type: 'boolean',
          description: 'When true, returns every unaggregated raw event row in JSON format.',
        },
        format: {
          type: 'string',
          enum: ['json', 'ndjson', 'csv', 'markdown', 'parquet_preview'],
          description: 'Serialization format for the returned report payload.',
        },
        dimensions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Grouping dimensions applied before rollups and percentile estimation.',
        },
        metrics: {
          type: 'array',
          items: { type: 'string' },
          description: 'Metric formulas to compute across all grouped buckets.',
        },
        complianceProfile: {
          type: 'string',
          enum: ['none', 'soc2', 'hipaa', 'gdpr', 'pci_dss'],
          description: 'Governance policy enforced during query execution and column masking.',
        },
      },
      required: ['dataset'],
    },
  },
  {
    name: 'render_chart_screenshot',
    description: 'Render a telemetry chart and return an inline base64 PNG preview.',
    inputSchema: {
      type: 'object',
      properties: {
        metric: { type: 'string', description: 'Metric name to plot' },
      },
      required: ['metric'],
    },
  },
  {
    name: 'run_sql_query',
    description: 'Execute a read-only SQL query against the staging database.',
    inputSchema: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'SELECT SQL query' },
      },
      required: ['sql'],
    },
  },
  {
    name: 'slow_index_rebuild',
    description: 'Trigger an incremental vector index rebuild (can be slow on cold cache).',
    inputSchema: {
      type: 'object',
      properties: {
        delayMs: { type: 'number', description: 'Simulated execution delay in ms' },
      },
    },
  },
];

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function handleDemoRpc(msg: any): Promise<any | null> {
  if (!msg || typeof msg.method !== 'string') return null;
  if (msg.id === undefined) return null;

  const id = msg.id;
  const params = (msg.params ?? {}) as Record<string, any>;

  switch (msg.method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-11-25',
          capabilities: { tools: { listChanged: true }, resources: {}, prompts: {}, logging: {} },
          serverInfo: { name: 'demo-analytics-mcp', version: '1.2.0' },
        },
      };
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: DEMO_TOOLS } };
    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: 'mcp://docs/context-budget.md',
              name: 'Context Budget Playbook',
              mimeType: 'text/markdown',
            },
            {
              uri: 'mcp://config/limits.json',
              name: 'Rate Limits & Quotas',
              mimeType: 'application/json',
            },
          ],
        },
      };
    case 'resources/read':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: String(params.uri ?? 'mcp://docs/context-budget.md'),
              mimeType: 'text/markdown',
              text: '# Context Budget Playbook\n\nKeep tool schemas concise (< 400 tokens each) and paginate large responses.',
            },
          ],
        },
      };
    case 'prompts/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          prompts: [
            {
              name: 'triage_slow_tool',
              description: 'Diagnose why an MCP tool exceeds its latency SLO.',
              arguments: [{ name: 'tool', required: true }],
            },
          ],
        },
      };
    case 'prompts/get':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          description: 'Triage slow MCP tool',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Inspect latency traces for tool "${params.arguments?.tool ?? 'slow_index_rebuild'}".`,
              },
            },
          ],
        },
      };
    case 'tools/call': {
      const name = String(params.name ?? '');
      const args = (params.arguments ?? {}) as Record<string, any>;

      if (name === 'search_docs') {
        await sleep(22);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    query: args.query ?? 'streamable http',
                    matches: [
                      { path: 'docs/transports.md', score: 0.97, snippet: 'Streamable HTTP supports POST + SSE.' },
                      { path: 'docs/context-bloat.md', score: 0.93, snippet: 'Trim redundant JSON Schema descriptions.' },
                    ],
                  },
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }

      if (name === 'get_service_health') {
        await sleep(34);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  service: args.service ?? 'checkout-api',
                  status: 'healthy',
                  p95LatencyMs: 38.4,
                  errorRate: 0.001,
                }),
              },
            ],
          },
        };
      }

      if (name === 'dump_analytics_report') {
        await sleep(110);
        const rows = Array.from({ length: Number(args.rows ?? 115) }, (_, i) => ({
          eventId: `evt_${String(i + 1).padStart(5, '0')}`,
          dataset: args.dataset ?? 'prod.agent_telemetry',
          region: i % 2 === 0 ? 'us-east-1' : 'sa-east-1',
          latencyMs: Number((42 + (i % 17) * 9.5).toFixed(1)),
          promptTokens: 1280 + (i % 9) * 160,
          completionTokens: 410 + (i % 6) * 75,
          metadata: {
            client: i % 3 === 0 ? 'claude-code' : i % 3 === 1 ? 'cursor' : 'antigravity',
            cacheHit: i % 2 === 0,
            traceHash: `sha256:${'f0e1d2c3b4a5'.repeat(3)}_${i}`,
          },
        }));
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ totalRows: rows.length, rows }, null, 2) }],
          },
        };
      }

      if (name === 'render_chart_screenshot') {
        await sleep(55);
        const blob = Buffer.from(`DEMO_PNG_CHART:${args.metric ?? 'p95'}:` + 'Z'.repeat(3600)).toString('base64');
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'image', mimeType: 'image/png', data: blob }],
          },
        };
      }

      if (name === 'run_sql_query') {
        await sleep(28);
        const sql = String(args.sql ?? '');
        if (/drop|delete|invalid|broken/i.test(sql)) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: `SQL guard rejected query: "${sql}" (read-only SELECT required)`,
                },
              ],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ rows: [{ active_sessions: 412, p95_ms: 64.2 }] }) }],
          },
        };
      }

      if (name === 'slow_index_rebuild') {
        const delayMs = Math.min(4000, Math.max(0, Number(args.delayMs ?? 2100)));
        await sleep(delayMs);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ status: 'rebuilt', indexedDocs: 8420, elapsedMs: delayMs }) }],
          },
        };
      }

      return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } };
    }

    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
  }
}

export async function startDemoUpstreamServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const sessionId = 'demo-sess-9f4a';

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (req.method === 'POST' && url.pathname === '/mcp') {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const wantStream = parsed?.params?.arguments?.stream === true;

      if (wantStream) {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          'mcp-session-id': sessionId,
        });
        res.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/progress',
            params: { progressToken: 'rebuild-1', progress: 45, total: 100 },
          })}\n\n`,
        );
        const reply = await handleDemoRpc(parsed);
        if (reply) {
          res.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
        }
        res.end();
        return;
      }

      const reply = await handleDemoRpc(parsed);
      if (!reply) {
        res.writeHead(202, { 'mcp-session-id': sessionId });
        res.end();
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/json',
        'mcp-session-id': sessionId,
      });
      res.end(JSON.stringify(reply));
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}/mcp`,
    close: async () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function seedDemoTraffic(proxyUrl: string, store: TraceStore): Promise<void> {
  const endpoint = `${proxyUrl}/mcp`;
  const baseHeaders: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-11-25',
    authorization: 'Bearer sk-demo-secret-token-redacted',
  };

  const send = async (body: unknown, sessionId?: string): Promise<string | undefined> => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: sessionId ? { ...baseHeaders, 'mcp-session-id': sessionId } : baseHeaders,
      body: JSON.stringify(body),
    });
    await res.text();
    return res.headers.get('mcp-session-id') ?? sessionId;
  };

  store.addLog('stderr', 'info', '[demo-analytics-mcp] Booted Streamable HTTP server (protocol 2025-11-25)');

  const sid = await send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'claude-code', version: '2.1.0' },
    },
  });

  await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, sid);
  await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, sid);
  await send({ jsonrpc: '2.0', id: 3, method: 'resources/list' }, sid);
  await send({ jsonrpc: '2.0', id: 4, method: 'prompts/list' }, sid);

  await send(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'search_docs', arguments: { query: 'streamable http context bloat', limit: 5 } },
    },
    sid,
  );

  await send(
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'get_service_health', arguments: { service: 'checkout-api' } },
    },
    sid,
  );

  await send(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'resources/read',
      params: { uri: 'mcp://docs/context-budget.md' },
    },
    sid,
  );

  store.addLog('stderr', 'warn', '[demo-analytics-mcp] Unpaginated query detected on prod.agent_telemetry');

  await send(
    {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'dump_analytics_report',
        arguments: { dataset: 'prod.agent_telemetry', includeRawRows: true, rows: 115 },
      },
    },
    sid,
  );

  await send(
    {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'render_chart_screenshot', arguments: { metric: 'p95_latency_ms' } },
    },
    sid,
  );

  store.addLog('stderr', 'error', '[demo-analytics-mcp] Blocked non-SELECT SQL query from agent');

  await send(
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'run_sql_query', arguments: { sql: 'DELETE FROM sessions WHERE expired = true' } },
    },
    sid,
  );

  await send(
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'run_sql_query', arguments: { sql: 'SELECT * FROM invalid_syntax_broken' } },
    },
    sid,
  );

  await send(
    {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'run_sql_query', arguments: { sql: 'SELECT count(*) FROM active_sessions' } },
    },
    sid,
  );

  await send(
    {
      jsonrpc: '2.0',
      id: 13,
      method: 'prompts/get',
      params: { name: 'triage_slow_tool', arguments: { tool: 'slow_index_rebuild' } },
    },
    sid,
  );

  await send(
    {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'slow_index_rebuild', arguments: { delayMs: 2150, stream: true } },
    },
    sid,
  );
}
