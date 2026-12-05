import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { NdjsonLineSplitter } from '../../src/core/jsonrpc.js';

const VERBOSE_ENTERPRISE_DESCRIPTION =
  'Queries the multi-region enterprise analytics warehouse with full lineage metadata, ' +
  'per-column statistical profiles, audit trails, compliance tags, historical comparison deltas, ' +
  'and automatic schema inference across all connected data marts. Always specify explicit filters, ' +
  'pagination cursors, time ranges, aggregation granularities, and output schemas to avoid full table scans. ' +
  'Supported dialects include ANSI SQL, BigQuery Legacy, Snowflake Extended, and DuckDB Vectorized. '.repeat(6);

export const MOCK_TOOLS = [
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
    description: VERBOSE_ENTERPRISE_DESCRIPTION,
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

export const MOCK_RESOURCES = [
  {
    uri: 'mcp://docs/architecture.md',
    name: 'Architecture Overview',
    mimeType: 'text/markdown',
    description: 'Core architecture and transport guarantees.',
  },
  {
    uri: 'mcp://config/runtime.json',
    name: 'Runtime Configuration',
    mimeType: 'application/json',
    description: 'Active server runtime configuration.',
  },
];

export const MOCK_PROMPTS = [
  {
    name: 'investigate_incident',
    description: 'Guided runbook for investigating elevated MCP tool latency.',
    arguments: [{ name: 'service', description: 'Affected service name', required: true }],
  },
];

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export async function handleMockRpcMessage(msg: any): Promise<any | null> {
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
    return null;
  }

  // Notifications expect no response
  if (!('id' in msg) || msg.id === undefined) {
    return null;
  }

  const id = msg.id;
  const params = (msg.params ?? {}) as Record<string, any>;

  switch (msg.method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion ?? '2025-11-25',
          capabilities: {
            tools: { listChanged: true },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
            logging: {},
          },
          serverInfo: {
            name: 'mock-analytics-mcp',
            version: '1.2.0',
          },
        },
      };

    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };

    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: MOCK_TOOLS } };

    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: MOCK_RESOURCES } };

    case 'resources/read': {
      const uri = String(params.uri ?? '');
      if (uri === 'mcp://docs/architecture.md') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'text/markdown',
                text: '# Architecture\n\nMCP Lens captures stdio and Streamable HTTP frames in real time.',
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32002, message: `Resource not found: ${uri}` },
      };
    }

    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: MOCK_PROMPTS } };

    case 'prompts/get':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          description: 'Incident investigation prompt',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Investigate elevated latency for service ${params.arguments?.service ?? 'checkout-api'}.`,
              },
            },
          ],
        },
      };

    case 'tools/call': {
      const name = String(params.name ?? '');
      const args = (params.arguments ?? {}) as Record<string, any>;

      if (name === 'search_docs') {
        await sleep(18);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    query: args.query ?? 'mcp',
                    hits: [
                      { title: 'Streamable HTTP Transport', score: 0.96, path: 'docs/http.md' },
                      { title: 'Context Bloat Profiling', score: 0.91, path: 'docs/bloat.md' },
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
        await sleep(25);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  service: args.service ?? 'billing-api',
                  status: 'healthy',
                  p95LatencyMs: 42.3,
                  errorRate: 0.002,
                }),
              },
            ],
          },
        };
      }

      if (name === 'dump_analytics_report') {
        await sleep(95);
        const rows = Array.from({ length: Number(args.rows ?? 140) }, (_, i) => ({
          eventId: `evt_${String(i + 1).padStart(5, '0')}`,
          dataset: args.dataset ?? 'prod.checkout_events',
          region: i % 2 === 0 ? 'us-east-1' : 'eu-central-1',
          latencyMs: Number((35 + (i % 19) * 11.4).toFixed(1)),
          promptTokens: 1420 + (i % 7) * 185,
          completionTokens: 480 + (i % 5) * 90,
          metadata: {
            agent: 'claude-code',
            cacheHit: i % 3 === 0,
            traceHash: `sha256:${'a1b2c3d4e5f6'.repeat(3)}_${i}`,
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
        await sleep(60);
        const base64Blob = Buffer.from(`MOCK_PNG_CHART:${args.metric ?? 'latency'}:` + 'X'.repeat(4200)).toString(
          'base64',
        );
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'image',
                mimeType: 'image/png',
                data: base64Blob,
              },
            ],
          },
        };
      }

      if (name === 'run_sql_query') {
        await sleep(30);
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
                  text: `SQL execution rejected: read-only guard blocked or syntax error in "${sql}"`,
                },
              ],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ rows: [{ count: 1284 }], sql }) }],
          },
        };
      }

      if (name === 'slow_index_rebuild') {
        const delayMs = Math.min(5000, Math.max(0, Number(args.delayMs ?? 2150)));
        await sleep(delayMs);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ rebuilt: true, elapsedMs: delayMs }) }],
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown tool: ${name}` },
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      };
  }
}

export async function startMockHttpMcpServer(port = 0): Promise<{
  server: Server;
  url: string;
  origin: string;
  close: () => Promise<void>;
}> {
  const sseClients = new Set<ServerResponse>();
  const sessionId = 'mock-session-001';

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    // Legacy SSE endpoint or Streamable HTTP GET stream
    if (req.method === 'GET' && (url.pathname === '/sse' || url.pathname === '/mcp')) {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        'mcp-session-id': sessionId,
      });

      const addr = server.address() as AddressInfo;
      const origin = `http://127.0.0.1:${addr.port}`;
      if (url.pathname === '/sse') {
        res.write(`event: endpoint\ndata: ${origin}/messages?sessionId=${sessionId}\n\n`);
      } else {
        res.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/message',
            params: { level: 'info', data: 'Streamable HTTP notification channel connected' },
          })}\n\n`,
        );
      }

      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (req.method === 'DELETE' && url.pathname === '/mcp') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'POST' && (url.pathname === '/mcp' || url.pathname === '/messages')) {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      const parsed = JSON.parse(raw);

      // Optional Streamable HTTP SSE mode when query ?stream=1 or args.stream === true
      const wantStream =
        url.searchParams.get('stream') === '1' ||
        parsed?.params?.arguments?.stream === true;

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
            params: { progressToken: 'p1', progress: 50, total: 100 },
          })}\n\n`,
        );
        const reply = await handleMockRpcMessage(parsed);
        if (reply) {
          res.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
        }
        res.end();
        return;
      }

      const reply = await handleMockRpcMessage(parsed);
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

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${addr.port}`;

  return {
    server,
    origin,
    url: `${origin}/mcp`,
    close: async () => {
      for (const client of sseClients) {
        client.end();
      }
      sseClients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// Run as stdio MCP server when executed directly
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  process.stderr.write('[mock-analytics-mcp] Ready on stdio transport\n');
  const splitter = new NdjsonLineSplitter();
  process.stdin.on('data', (chunk: Buffer) => {
    for (const line of splitter.push(chunk)) {
      void (async () => {
        try {
          const parsed = JSON.parse(line);
          const reply = await handleMockRpcMessage(parsed);
          if (reply) {
            process.stdout.write(`${JSON.stringify(reply)}\n`);
          }
        } catch (err: any) {
          process.stderr.write(`[mock-analytics-mcp] Parse error: ${err?.message ?? err}\n`);
        }
      })();
    }
  });
}
