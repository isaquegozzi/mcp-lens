import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { parseJsonRpcPayload } from '../core/jsonrpc.js';
import type { ReplayController } from '../core/replay.js';
import type { TraceStore } from '../core/store.js';
import { redactHeaders } from '../shared/redact.js';
import type { HttpExchangeMeta, ReplayRequestPayload, RpcExchange } from '../shared/types.js';
import { rewriteLegacyEndpointChunk, SseParser } from './sse-parser.js';

export interface HttpProxyOptions {
  targetUrl: string;
  host?: string;
  port?: number;
  strictPort?: boolean;
  extraHeaders?: Record<string, string>;
  redact?: boolean;
  store: TraceStore;
  replayController: ReplayController;
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

async function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

export class HttpProxy {
  private server: Server | null = null;
  private boundPort = 0;
  private readonly target: URL;
  private lastLiveHeaders: Record<string, string> = {};
  private lastSessionId: string | undefined;
  private lastProtocolVersion: string | undefined;

  constructor(private readonly options: HttpProxyOptions) {
    this.target = new URL(options.targetUrl);
  }

  get url(): string {
    const host = this.options.host ?? '127.0.0.1';
    return `http://${host}:${this.boundPort}`;
  }

  get port(): number {
    return this.boundPort;
  }

  async start(): Promise<{ url: string; port: number }> {
    const host = this.options.host ?? '127.0.0.1';
    const startPort = this.options.port ?? 4821;
    const maxAttempts = this.options.strictPort ? 1 : 25;

    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidatePort = startPort === 0 ? 0 : startPort + attempt;
      try {
        await this.listenOn(host, candidatePort);
        this.options.replayController.register((payload) => this.executeReplay(payload));
        this.options.store.updateMeta({
          connected: true,
          canReplay: true,
          proxyUrl: this.url,
        });
        this.options.store.addLog(
          'transport',
          'info',
          `HTTP/Streamable MCP proxy listening on ${this.url} -> ${this.target.toString()}`,
        );
        return { url: this.url, port: this.boundPort };
      } catch (err: any) {
        lastError = err;
        if (err?.code !== 'EADDRINUSE' || this.options.strictPort || startPort === 0) {
          throw err;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Failed to bind HTTP proxy port');
  }

  private listenOn(host: string, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        this.server = server;
        const addr = server.address() as AddressInfo;
        this.boundPort = addr.port;
        resolve();
      });
    });
  }

  private resolveUpstreamUrl(reqUrl: string | undefined): URL {
    const incoming = new URL(reqUrl ?? '/', 'http://localhost');
    if (incoming.pathname === '/' && this.target.pathname && this.target.pathname !== '/') {
      const resolved = new URL(this.target.toString());
      if (incoming.search) {
        resolved.search = incoming.search;
      }
      return resolved;
    }
    return new URL(`${incoming.pathname}${incoming.search}`, this.target.origin);
  }

  private buildUpstreamHeaders(incoming: IncomingMessage['headers']): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, rawVal] of Object.entries(incoming)) {
      if (rawVal === undefined) continue;
      const lower = key.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower)) continue;
      if (lower === 'accept-encoding') continue;
      out[key] = Array.isArray(rawVal) ? rawVal.join(', ') : rawVal;
    }
    if (this.options.extraHeaders) {
      for (const [k, v] of Object.entries(this.options.extraHeaders)) {
        out[k] = v;
      }
    }
    return out;
  }

  private captureLiveSessionHeaders(headers: Record<string, string>): void {
    const keep = ['authorization', 'x-api-key', 'mcp-session-id', 'mcp-protocol-version', 'cookie'];
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (keep.includes(lower)) {
        this.lastLiveHeaders[k] = v;
      }
      if (lower === 'mcp-session-id') this.lastSessionId = v;
      if (lower === 'mcp-protocol-version') this.lastProtocolVersion = v;
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const upstreamUrl = this.resolveUpstreamUrl(req.url);
    const upstreamHeaders = this.buildUpstreamHeaders(req.headers);
    const redact = this.options.redact ?? true;

    this.captureLiveSessionHeaders(upstreamHeaders);

    let bodyBuffer: Buffer | undefined;
    let requestBodyText = '';
    if (method !== 'GET' && method !== 'HEAD') {
      bodyBuffer = await readRequestBody(req);
      requestBodyText = bodyBuffer.toString('utf8');
    }

    const baseHttpMeta: HttpExchangeMeta = {
      method,
      path: `${upstreamUrl.pathname}${upstreamUrl.search}`,
      sessionId: upstreamHeaders['mcp-session-id'] ?? this.lastSessionId,
      protocolVersion: upstreamHeaders['mcp-protocol-version'] ?? this.lastProtocolVersion,
      requestHeaders: redactHeaders(upstreamHeaders, redact),
    };

    if (requestBodyText) {
      this.options.store.ingestRaw(requestBodyText, {
        direction: 'client->server',
        origin: 'live',
        httpMeta: baseHttpMeta,
      });
    }

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const upstreamRes = await fetch(upstreamUrl, {
        method,
        headers: upstreamHeaders,
        body: bodyBuffer && bodyBuffer.length > 0 ? new Uint8Array(bodyBuffer) : undefined,
        signal: abortController.signal,
      });

      const responseHeadersRaw: Record<string, string> = {};
      upstreamRes.headers.forEach((value, key) => {
        responseHeadersRaw[key] = value;
      });

      const upstreamSessionId = upstreamRes.headers.get('mcp-session-id') ?? undefined;
      if (upstreamSessionId) {
        this.lastSessionId = upstreamSessionId;
        this.lastLiveHeaders['Mcp-Session-Id'] = upstreamSessionId;
      }

      const contentType = upstreamRes.headers.get('content-type') ?? '';
      const isSse = contentType.toLowerCase().includes('text/event-stream');

      const responseHttpMeta: HttpExchangeMeta = {
        ...baseHttpMeta,
        statusCode: upstreamRes.status,
        contentType,
        sessionId: upstreamSessionId ?? baseHttpMeta.sessionId,
        isSse,
        responseHeaders: redactHeaders(responseHeadersRaw, redact),
      };

      // Copy safe response headers back to MCP client
      for (const [key, value] of Object.entries(responseHeadersRaw)) {
        const lower = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(lower) || lower === 'content-encoding') continue;
        res.setHeader(key, value);
      }

      if (isSse) {
        res.setHeader('cache-control', 'no-cache');
        res.setHeader('x-accel-buffering', 'no');
        res.statusCode = upstreamRes.status;
        res.flushHeaders();

        this.options.store.addLog(
          'transport',
          'info',
          `SSE stream opened (${method} ${upstreamUrl.pathname}, status=${upstreamRes.status})`,
        );

        const parser = new SseParser();
        if (upstreamRes.body) {
          const reader = upstreamRes.body.getReader();
          const decoder = new TextDecoder();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              const decoded = decoder.decode(value, { stream: true });
              const rewritten = rewriteLegacyEndpointChunk(decoded, this.target.origin, this.url);

              if (!res.destroyed && res.writable) {
                res.write(rewritten);
              }

              for (const ev of parser.push(decoded)) {
                if (ev.data) {
                  this.options.store.ingestRaw(ev.data, {
                    direction: 'server->client',
                    origin: 'live',
                    httpMeta: responseHttpMeta,
                  });
                }
              }
            }
            for (const ev of parser.flush()) {
              if (ev.data) {
                this.options.store.ingestRaw(ev.data, {
                  direction: 'server->client',
                  origin: 'live',
                  httpMeta: responseHttpMeta,
                });
              }
            }
          } catch (streamErr: any) {
            if (streamErr?.name !== 'AbortError') {
              this.options.store.addLog('transport', 'warn', `SSE stream ended: ${streamErr?.message ?? streamErr}`);
            }
          }
        }
        if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      // Non-SSE response (JSON, 202 Accepted, 204 No Content, errors)
      const resBuf = Buffer.from(await upstreamRes.arrayBuffer());
      res.statusCode = upstreamRes.status;
      res.setHeader('content-length', String(resBuf.length));
      res.end(resBuf);

      if (resBuf.length > 0 && contentType.toLowerCase().includes('json')) {
        this.options.store.ingestRaw(resBuf.toString('utf8'), {
          direction: 'server->client',
          origin: 'live',
          httpMeta: responseHttpMeta,
        });
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (!res.writableEnded) res.end();
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.options.store.addLog('proxy', 'error', `Upstream request failed (${method} ${upstreamUrl}): ${message}`);
      if (!res.headersSent) {
        res.statusCode = 502;
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32000, message: `mcp-lens upstream error: ${message}` },
          }),
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  }

  private async executeReplay(payload: ReplayRequestPayload): Promise<RpcExchange> {
    const replayId = `mcplens-replay-${randomUUID().slice(0, 8)}`;
    const rpcRequest = {
      jsonrpc: '2.0' as const,
      id: replayId,
      method: payload.method,
      ...(payload.params !== undefined ? { params: payload.params } : {}),
    };

    const replayUrl = payload.targetPath
      ? new URL(payload.targetPath, this.target.origin)
      : new URL(this.target.toString());

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...this.lastLiveHeaders,
      ...(this.options.extraHeaders ?? {}),
    };

    const redact = this.options.redact ?? true;
    const reqHttpMeta: HttpExchangeMeta = {
      method: 'POST',
      path: `${replayUrl.pathname}${replayUrl.search}`,
      sessionId: this.lastSessionId,
      protocolVersion: this.lastProtocolVersion,
      requestHeaders: redactHeaders(headers, redact),
    };

    const reqExchange = this.options.store.ingestMessage(rpcRequest, {
      direction: 'client->server',
      origin: 'replay',
      replayedFromId: payload.exchangeId,
      httpMeta: reqHttpMeta,
    });

    const upstreamRes = await fetch(replayUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(rpcRequest),
    });

    const contentType = upstreamRes.headers.get('content-type') ?? '';
    const responseHeadersRaw: Record<string, string> = {};
    upstreamRes.headers.forEach((v, k) => {
      responseHeadersRaw[k] = v;
    });

    const resHttpMeta: HttpExchangeMeta = {
      ...reqHttpMeta,
      statusCode: upstreamRes.status,
      contentType,
      isSse: contentType.toLowerCase().includes('text/event-stream'),
      responseHeaders: redactHeaders(responseHeadersRaw, redact),
    };

    let finalExchange: RpcExchange | null = reqExchange;

    if (resHttpMeta.isSse && upstreamRes.body) {
      const parser = new SseParser();
      const text = await upstreamRes.text();
      const events = [...parser.push(text), ...parser.flush()];
      for (const ev of events) {
        const msgs = parseJsonRpcPayload(ev.data);
        for (const msg of msgs) {
          const ex = this.options.store.ingestMessage(msg, {
            direction: 'server->client',
            origin: 'replay',
            httpMeta: resHttpMeta,
          });
          if (ex && ex.id === reqExchange?.id) {
            finalExchange = ex;
          }
        }
      }
    } else {
      const text = await upstreamRes.text();
      const msgs = parseJsonRpcPayload(text);
      for (const msg of msgs) {
        const ex = this.options.store.ingestMessage(msg, {
          direction: 'server->client',
          origin: 'replay',
          httpMeta: resHttpMeta,
        });
        if (ex && ex.id === reqExchange?.id) {
          finalExchange = ex;
        }
      }
      if (msgs.length === 0 && !upstreamRes.ok) {
        const synthesized = this.options.store.ingestMessage(
          {
            jsonrpc: '2.0',
            id: replayId,
            error: {
              code: -32000,
              message: `HTTP ${upstreamRes.status}: ${text.slice(0, 300) || upstreamRes.statusText}`,
            },
          },
          {
            direction: 'server->client',
            origin: 'replay',
            httpMeta: resHttpMeta,
          },
        );
        if (synthesized) finalExchange = synthesized;
      }
    }

    if (!finalExchange) {
      throw new Error('Failed to record replay exchange.');
    }
    return finalExchange;
  }

  async stop(): Promise<void> {
    this.options.replayController.unregister();
    this.options.store.updateMeta({ connected: false, canReplay: false });
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
}
