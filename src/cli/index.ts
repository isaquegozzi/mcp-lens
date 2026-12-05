import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ReplayController } from '../core/replay.js';
import { TraceStore } from '../core/store.js';
import { HttpProxy } from '../proxy/http-proxy.js';
import { StdioProxy } from '../proxy/stdio-proxy.js';
import { DashboardServer } from '../server/dashboard-server.js';
import { parseCliArgs } from './args.js';
import { seedDemoTraffic, startDemoUpstreamServer } from './demo.js';

function logStderr(quiet: boolean, message: string): void {
  if (!quiet) {
    process.stderr.write(`${message}\n`);
  }
}

function openBrowser(url: string): void {
  const platform = process.platform;
  const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch {
    // Best-effort only
  }
}

async function saveTraceIfConfigured(store: TraceStore, exportPath?: string, quiet = false): Promise<void> {
  if (!exportPath) return;
  try {
    const fullPath = resolve(exportPath);
    const trace = store.exportTrace();
    await writeFile(fullPath, JSON.stringify(trace, null, 2), 'utf8');
    logStderr(quiet, `[mcp-lens] Trace exported to ${fullPath}`);
  } catch (err) {
    logStderr(false, `[mcp-lens] Failed to export trace: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function main(): Promise<void> {
  const cmd = parseCliArgs(process.argv.slice(2));
  const opts = cmd.options;

  const targetLabel =
    cmd.kind === 'stdio'
      ? `${cmd.command} ${cmd.args.join(' ')}`.trim()
      : cmd.kind === 'proxy'
        ? cmd.targetUrl
        : cmd.kind === 'inspect'
          ? resolve(cmd.filePath)
          : 'demo-analytics-mcp (built-in Streamable HTTP)';

  const store = new TraceStore({
    mode: cmd.kind === 'proxy' ? 'http' : cmd.kind,
    target: targetLabel,
    maxExchanges: opts.maxEvents,
    redact: opts.redact,
    thresholds: opts.thresholds,
    tokenizerMode: opts.tokenizerMode,
  });

  const replayController = new ReplayController();
  const dashboard = new DashboardServer({
    store,
    replayController,
    host: opts.host,
    port: opts.uiPort,
    strictPort: opts.strictPort,
  });

  const { url: uiUrl } = await dashboard.start();

  let cleanupExtra: (() => Promise<void>) | null = null;
  let shuttingDown = false;

  const shutdown = async (exitCode = 0): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    await saveTraceIfConfigured(store, opts.exportPath, opts.quiet);
    if (cleanupExtra) {
      await cleanupExtra().catch(() => undefined);
    }
    await dashboard.stop().catch(() => undefined);
    process.exit(exitCode);
  };

  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));

  if (cmd.kind === 'inspect') {
    const raw = await readFile(resolve(cmd.filePath), 'utf8');
    store.importTrace(JSON.parse(raw));
    logStderr(opts.quiet, `[mcp-lens] Inspecting trace: ${resolve(cmd.filePath)}`);
    logStderr(opts.quiet, `[mcp-lens] Dashboard: ${uiUrl}`);
    if (opts.open) openBrowser(uiUrl);
    return;
  }

  if (cmd.kind === 'stdio') {
    const proxy = new StdioProxy({
      command: cmd.command,
      args: cmd.args,
      store,
      replayController,
    });
    cleanupExtra = () => proxy.stop();

    logStderr(opts.quiet, `[mcp-lens] Stdio proxy active -> ${targetLabel}`);
    logStderr(opts.quiet, `[mcp-lens] Dashboard: ${uiUrl}`);
    if (opts.open) openBrowser(uiUrl);

    const exitCode = await proxy.start();
    await shutdown(exitCode ?? 0);
    return;
  }

  if (cmd.kind === 'proxy') {
    const proxy = new HttpProxy({
      targetUrl: cmd.targetUrl,
      host: opts.host,
      port: cmd.proxyPort,
      strictPort: opts.strictPort,
      extraHeaders: cmd.headers,
      redact: opts.redact,
      store,
      replayController,
    });
    const { url: proxyUrl } = await proxy.start();
    cleanupExtra = () => proxy.stop();

    logStderr(opts.quiet, `[mcp-lens] HTTP/Streamable MCP proxy: ${proxyUrl} -> ${cmd.targetUrl}`);
    logStderr(opts.quiet, `[mcp-lens] Dashboard: ${uiUrl}`);
    if (opts.open) openBrowser(uiUrl);
    return;
  }

  if (cmd.kind === 'demo') {
    const upstream = await startDemoUpstreamServer();
    const proxy = new HttpProxy({
      targetUrl: upstream.url,
      host: opts.host,
      port: cmd.proxyPort,
      strictPort: opts.strictPort,
      redact: opts.redact,
      store,
      replayController,
    });
    const { url: proxyUrl } = await proxy.start();
    cleanupExtra = async () => {
      await proxy.stop();
      await upstream.close();
    };

    logStderr(opts.quiet, `[mcp-lens] Demo MCP proxy: ${proxyUrl}/mcp`);
    logStderr(opts.quiet, `[mcp-lens] Dashboard: ${uiUrl}`);
    if (opts.open) openBrowser(uiUrl);

    void seedDemoTraffic(proxyUrl, store).catch((err) => {
      store.addLog('system', 'error', `Demo seed failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
}

main().catch((err) => {
  process.stderr.write(`[mcp-lens] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
