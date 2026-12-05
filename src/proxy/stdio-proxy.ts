import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Readable, Writable } from 'node:stream';
import { isJsonRpcResponse, NdjsonLineSplitter, parseJsonRpcPayload } from '../core/jsonrpc.js';
import type { ReplayController } from '../core/replay.js';
import type { TraceStore } from '../core/store.js';
import type { ReplayRequestPayload, RpcExchange } from '../shared/types.js';

const REPLAY_ID_PREFIX = '__mcplens_replay_';

export interface StdioProxyOptions {
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  store: TraceStore;
  replayController: ReplayController;
  input?: Readable;
  output?: Writable;
  errorOutput?: Writable;
  forwardStderr?: boolean;
  replayTimeoutMs?: number;
}

interface PendingReplay {
  resolve: (exchange: RpcExchange) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

function inferLogLevel(line: string): 'info' | 'warn' | 'error' {
  const lower = line.toLowerCase();
  if (
    lower.includes('error') ||
    lower.includes('exception') ||
    lower.includes('fatal') ||
    lower.includes('traceback') ||
    lower.includes('enoent')
  ) {
    return 'error';
  }
  if (lower.includes('warn') || lower.includes('deprecated')) {
    return 'warn';
  }
  return 'info';
}

export class StdioProxy {
  private child: ChildProcess | null = null;
  private readonly pendingReplays = new Map<string, PendingReplay>();
  private exitPromise: Promise<number | null> | null = null;
  private closed = false;

  constructor(private readonly options: StdioProxyOptions) {}

  start(): Promise<number | null> {
    const {
      command,
      args,
      cwd,
      env,
      store,
      replayController,
      input = process.stdin,
      output = process.stdout,
      errorOutput = process.stderr,
      forwardStderr = true,
    } = this.options;

    const child = spawn(command, args, {
      cwd,
      env: env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;

    store.updateMeta({ connected: true, canReplay: true });
    store.addLog('transport', 'info', `Spawned stdio MCP server: ${command} ${args.join(' ')}`.trim());

    const clientSplitter = new NdjsonLineSplitter();
    const serverSplitter = new NdjsonLineSplitter();
    const stderrSplitter = new NdjsonLineSplitter();

    // Client -> Server: forward raw bytes immediately, inspect asynchronously
    const onInputData = (chunk: Buffer | string): void => {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
        child.stdin.write(chunk);
      }
      for (const line of clientSplitter.push(chunk)) {
        store.ingestRaw(line, { direction: 'client->server', origin: 'live' });
      }
    };

    const onInputEnd = (): void => {
      for (const line of clientSplitter.flush()) {
        store.ingestRaw(line, { direction: 'client->server', origin: 'live' });
      }
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.end();
      }
    };

    input.on('data', onInputData);
    input.on('end', onInputEnd);

    // Server -> Client: inspect line-by-line to intercept replay responses cleanly
    child.stdout?.on('data', (chunk: Buffer) => {
      for (const line of serverSplitter.push(chunk)) {
        this.handleServerLine(line, output);
      }
    });

    child.stdout?.on('end', () => {
      for (const line of serverSplitter.flush()) {
        this.handleServerLine(line, output);
      }
    });

    // Server stderr: forward to stderr AND record into dashboard logs
    child.stderr?.on('data', (chunk: Buffer) => {
      if (forwardStderr && errorOutput.writable) {
        errorOutput.write(chunk);
      }
      for (const line of stderrSplitter.push(chunk)) {
        store.addLog('stderr', inferLogLevel(line), line);
      }
    });

    child.stderr?.on('end', () => {
      for (const line of stderrSplitter.flush()) {
        store.addLog('stderr', inferLogLevel(line), line);
      }
    });

    replayController.register((payload) => this.executeReplay(payload));

    this.exitPromise = new Promise<number | null>((resolve) => {
      child.on('error', (err) => {
        store.addLog('transport', 'error', `Child process error: ${err.message}`);
        this.cleanup(input, onInputData, onInputEnd);
        resolve(1);
      });

      child.on('exit', (code, signal) => {
        store.addLog(
          'transport',
          code === 0 || code === null ? 'info' : 'error',
          `Stdio MCP server exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`,
        );
        this.cleanup(input, onInputData, onInputEnd);
        resolve(code);
      });
    });

    return this.exitPromise;
  }

  private handleServerLine(line: string, output: Writable): void {
    const messages = parseJsonRpcPayload(line);

    if (messages.length === 1) {
      const msg = messages[0]!;
      if (
        isJsonRpcResponse(msg) &&
        typeof msg.id === 'string' &&
        msg.id.startsWith(REPLAY_ID_PREFIX)
      ) {
        // Intercepted replay response — never leak to live MCP client stdout!
        const pending = this.pendingReplays.get(msg.id);
        const exchange = this.options.store.ingestMessage(msg, {
          direction: 'server->client',
          origin: 'replay',
        });
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingReplays.delete(msg.id);
          if (exchange) {
            pending.resolve(exchange);
          } else {
            pending.reject(new Error('Replay response could not be correlated.'));
          }
        }
        return;
      }
    }

    // Normal server traffic: forward verbatim to MCP client stdout
    if (output.writable) {
      output.write(`${line}\n`);
    }
    if (messages.length > 0) {
      for (const msg of messages) {
        this.options.store.ingestMessage(msg, {
          direction: 'server->client',
          origin: 'live',
        });
      }
    }
  }

  private executeReplay(payload: ReplayRequestPayload): Promise<RpcExchange> {
    if (!this.child || !this.child.stdin || this.child.stdin.destroyed || !this.child.stdin.writable) {
      return Promise.reject(new Error('Stdio MCP server stdin is closed.'));
    }

    const replayId = `${REPLAY_ID_PREFIX}${randomUUID()}`;
    const rpcRequest = {
      jsonrpc: '2.0' as const,
      id: replayId,
      method: payload.method,
      ...(payload.params !== undefined ? { params: payload.params } : {}),
    };

    const timeoutMs = this.options.replayTimeoutMs ?? 30_000;

    return new Promise<RpcExchange>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingReplays.delete(replayId);
        reject(new Error(`Replay timed out after ${timeoutMs}ms waiting for response.`));
      }, timeoutMs);

      this.pendingReplays.set(replayId, { resolve, reject, timer });

      this.options.store.ingestMessage(rpcRequest, {
        direction: 'client->server',
        origin: 'replay',
        replayedFromId: payload.exchangeId,
      });

      this.child!.stdin!.write(`${JSON.stringify(rpcRequest)}\n`, (err) => {
        if (err) {
          clearTimeout(timer);
          this.pendingReplays.delete(replayId);
          reject(err);
        }
      });
    });
  }

  private cleanup(
    input: Readable,
    onInputData: (chunk: Buffer | string) => void,
    onInputEnd: () => void,
  ): void {
    if (this.closed) return;
    this.closed = true;

    input.off('data', onInputData);
    input.off('end', onInputEnd);

    this.options.replayController.unregister();
    this.options.store.updateMeta({ connected: false, canReplay: false });

    for (const [id, pending] of this.pendingReplays.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('MCP server exited before replay completed.'));
      this.pendingReplays.delete(id);
    }
  }

  async stop(): Promise<void> {
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      this.child.kill('SIGTERM');
      await Promise.race([
        this.exitPromise ?? Promise.resolve(null),
        new Promise<void>((r) => setTimeout(r, 2000)),
      ]);
      if (this.child.exitCode === null && !this.child.killed) {
        this.child.kill('SIGKILL');
      }
    }
  }
}
