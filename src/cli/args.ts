import { Command } from 'commander';
import { PACKAGE_VERSION } from '../core/store.js';
import type { BloatThresholds } from '../shared/types.js';

export interface CommonCliOptions {
  uiPort: number;
  host: string;
  strictPort: boolean;
  open: boolean;
  quiet: boolean;
  exportPath?: string;
  maxEvents: number;
  redact: boolean;
  tokenizerMode: 'o200k_base' | 'heuristic';
  thresholds: Partial<BloatThresholds>;
}

export type ParsedCliCommand =
  | {
      kind: 'stdio';
      command: string;
      args: string[];
      options: CommonCliOptions;
    }
  | {
      kind: 'proxy';
      targetUrl: string;
      proxyPort: number;
      headers: Record<string, string>;
      options: CommonCliOptions;
    }
  | {
      kind: 'inspect';
      filePath: string;
      options: CommonCliOptions;
    }
  | {
      kind: 'demo';
      proxyPort: number;
      options: CommonCliOptions;
    };

function parsePositiveInt(value: string, name: string): number {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid value for ${name}: "${value}"`);
  }
  return num;
}

function parseHeaders(rawHeaders: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of rawHeaders) {
    const idx = item.indexOf(':');
    if (idx <= 0) {
      throw new Error(`Invalid --header format "${item}". Expected "Key: Value".`);
    }
    const key = item.slice(0, idx).trim();
    const val = item.slice(idx + 1).trim();
    out[key] = val;
  }
  return out;
}

function extractCommonOptions(raw: Record<string, any>): CommonCliOptions {
  const thresholds: Partial<BloatThresholds> = {};
  if (raw.bloatToolTokens !== undefined) {
    thresholds.toolSchemaWarning = parsePositiveInt(String(raw.bloatToolTokens), '--bloat-tool-tokens');
  }
  if (raw.bloatResponseTokens !== undefined) {
    thresholds.responseTokensWarning = parsePositiveInt(
      String(raw.bloatResponseTokens),
      '--bloat-response-tokens',
    );
  }
  if (raw.bloatTotalTokens !== undefined) {
    thresholds.totalSchemaWarning = parsePositiveInt(String(raw.bloatTotalTokens), '--bloat-total-tokens');
  }

  return {
    uiPort: raw.uiPort !== undefined ? parsePositiveInt(String(raw.uiPort), '--ui-port') : 4820,
    host: typeof raw.host === 'string' ? raw.host : '127.0.0.1',
    strictPort: Boolean(raw.strictPort),
    open: Boolean(raw.open),
    quiet: Boolean(raw.quiet),
    exportPath: typeof raw.export === 'string' ? raw.export : undefined,
    maxEvents: raw.maxEvents !== undefined ? parsePositiveInt(String(raw.maxEvents), '--max-events') : 2000,
    redact: raw.redact !== false,
    tokenizerMode: raw.heuristic ? 'heuristic' : 'o200k_base',
    thresholds,
  };
}

function addSharedOptions(cmd: Command): Command {
  return cmd
    .option('--ui-port <port>', 'Local web dashboard port (auto-increments if busy)', '4820')
    .option('--host <host>', 'Bind host for local dashboard/proxy', '127.0.0.1')
    .option('--strict-port', 'Fail instead of auto-incrementing when port is in use', false)
    .option('--open', 'Open the web dashboard in your default browser on start', false)
    .option('-q, --quiet', 'Suppress startup banner on stderr', false)
    .option('--export <file>', 'Write trace JSON file automatically on exit')
    .option('--max-events <count>', 'Maximum RPC exchanges kept in memory', '2000')
    .option('--bloat-tool-tokens <n>', 'Warning threshold for single tool schema tokens')
    .option('--bloat-response-tokens <n>', 'Warning threshold for single response payload tokens')
    .option('--bloat-total-tokens <n>', 'Warning threshold for total tools/list schema tokens')
    .option('--no-redact', 'Disable automatic redaction of auth headers and secret keys')
    .option('--heuristic', 'Use zero-overhead heuristic token estimator instead of o200k_base', false);
}

export function parseCliArgs(argv: string[]): ParsedCliCommand {
  // Split at the first "--" so wrapped MCP command flags are never consumed by commander
  const dashIndex = argv.indexOf('--');
  const ownArgv = dashIndex === -1 ? argv : argv.slice(0, dashIndex);
  const wrappedCmd = dashIndex === -1 ? [] : argv.slice(dashIndex + 1);

  const program = new Command();
  program
    .name('mcp-lens')
    .description(
      'Real-time local proxy CLI & web dashboard to inspect, debug, and profile MCP servers (including context bloat analysis).',
    )
    .version(PACKAGE_VERSION)
    .configureOutput({
      writeOut: (str) => process.stderr.write(str),
      writeErr: (str) => process.stderr.write(str),
    });

  let parsed: ParsedCliCommand | null = null;

  // Shared options on root program (accepted before or after any subcommand)
  addSharedOptions(program);

  program
    .command('stdio')
    .description('Wrap a stdio MCP server: mcp-lens stdio -- <command> [args...]')
    .action((_opts, command: Command) => {
      if (wrappedCmd.length === 0) {
        throw new Error(
          'Missing MCP server command. Usage: mcp-lens -- <command> [args...]\nExample: mcp-lens -- npx -y @modelcontextprotocol/server-filesystem .',
        );
      }
      parsed = {
        kind: 'stdio',
        command: wrappedCmd[0]!,
        args: wrappedCmd.slice(1),
        options: extractCommonOptions(command.optsWithGlobals()),
      };
    });

  program
    .command('proxy')
    .description('Proxy an HTTP / Streamable HTTP / SSE MCP server')
    .requiredOption('-t, --target <url>', 'Upstream MCP server URL (e.g. http://localhost:3000/mcp)')
    .option('-p, --proxy-port <port>', 'Local proxy listen port', '4821')
    .option(
      '-H, --header <header>',
      'Extra upstream header (repeatable), e.g. "Authorization: Bearer ..."',
      (val: string, acc: string[]) => {
        acc.push(val);
        return acc;
      },
      [] as string[],
    )
    .action((opts, command: Command) => {
      // Validate URL early
      new URL(opts.target);
      parsed = {
        kind: 'proxy',
        targetUrl: opts.target,
        proxyPort: parsePositiveInt(String(opts.proxyPort ?? '4821'), '--proxy-port'),
        headers: parseHeaders(opts.header),
        options: extractCommonOptions(command.optsWithGlobals()),
      };
    });

  program
    .command('inspect <traceFile>')
    .description('Open an exported mcp-lens JSON trace offline in the dashboard')
    .action((traceFile: string, _opts, command: Command) => {
      parsed = {
        kind: 'inspect',
        filePath: traceFile,
        options: extractCommonOptions(command.optsWithGlobals()),
      };
    });

  program
    .command('demo')
    .description('Launch an interactive demo with a built-in MCP server and realistic traffic')
    .option('-p, --proxy-port <port>', 'Local proxy listen port for the demo', '4821')
    .action((opts, command: Command) => {
      parsed = {
        kind: 'demo',
        proxyPort: parsePositiveInt(String(opts.proxyPort ?? '4821'), '--proxy-port'),
        options: extractCommonOptions(command.optsWithGlobals()),
      };
    });

  program.action((opts) => {
    if (wrappedCmd.length > 0) {
      parsed = {
        kind: 'stdio',
        command: wrappedCmd[0]!,
        args: wrappedCmd.slice(1),
        options: extractCommonOptions(opts),
      };
      return;
    }
    program.help({ error: true });
  });

  program.parse(ownArgv, { from: 'user' });

  if (!parsed) {
    throw new Error('Unable to parse CLI command.');
  }
  return parsed;
}
