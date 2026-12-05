import { createInterface } from 'node:readline';

const VERBOSE_DESC =
  'Queries the multi-region enterprise analytics warehouse with full lineage metadata, ' +
  'statistical profiles, audit trails, compliance tags, and automatic schema inference. '.repeat(14);

const TOOLS = [
  {
    name: 'search_docs',
    description: 'Search indexed documentation.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'dump_analytics_report',
    description: VERBOSE_DESC,
    inputSchema: {
      type: 'object',
      properties: {
        dataset: { type: 'string', description: 'Dataset identifier' },
        rows: { type: 'number', description: 'Number of rows to return' },
      },
      required: ['dataset'],
    },
  },
  {
    name: 'render_chart_screenshot',
    description: 'Return inline base64 PNG preview.',
    inputSchema: { type: 'object', properties: { metric: { type: 'string' } } },
  },
  {
    name: 'run_sql_query',
    description: 'Execute read-only SQL query.',
    inputSchema: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
  },
];

process.stderr.write('[mock-stdio-mcp] started and waiting on stdin\n');

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stderr.write('[mock-stdio-mcp] invalid JSON received\n');
    return;
  }

  if (msg.id === undefined) {
    return;
  }

  const params = msg.params ?? {};
  let reply;

  if (msg.method === 'initialize') {
    reply = {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'mock-stdio-mcp', version: '1.0.0' },
      },
    };
  } else if (msg.method === 'tools/list') {
    reply = { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } };
  } else if (msg.method === 'tools/call') {
    const name = params.name;
    const args = params.arguments ?? {};
    if (name === 'search_docs') {
      reply = {
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: `Matches for: ${args.query ?? ''}` }] },
      };
    } else if (name === 'dump_analytics_report') {
      const payload = Array.from({ length: Number(args.rows ?? 120) }, (_, i) => ({
        row: i,
        dataset: args.dataset ?? 'prod.events',
        payload: 'analytics-record-detail-'.repeat(6),
      }));
      reply = {
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
      };
    } else if (name === 'render_chart_screenshot') {
      const b64 = Buffer.from('PNG_HEADER_' + 'A'.repeat(3000)).toString('base64');
      reply = {
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'image', mimeType: 'image/png', data: b64 }] },
      };
    } else if (name === 'run_sql_query') {
      process.stderr.write('[mock-stdio-mcp] error: unsafe SQL statement blocked\n');
      reply = {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `SQL blocked: ${args.sql ?? ''}` }],
        },
      };
    } else {
      reply = { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown tool: ${name}` } };
    }
  } else {
    reply = { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unknown method: ${msg.method}` } };
  }

  process.stdout.write(`${JSON.stringify(reply)}\n`);
});
