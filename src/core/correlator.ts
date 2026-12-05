import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import type {
  Direction,
  ExchangeOrigin,
  HttpExchangeMeta,
  JsonRpcId,
  JsonRpcMessage,
  PeerInfo,
  RpcExchange,
} from '../shared/types.js';
import {
  categorizeMethod,
  detectBinaryBlob,
  extractMcpSemanticMeta,
  extractToolError,
  isJsonRpcNotification,
  isJsonRpcRequest,
  isJsonRpcResponse,
  isRecord,
} from './jsonrpc.js';
import type { TokenEstimator } from './tokenizer.js';

export interface IngestContext {
  direction: Direction;
  origin?: ExchangeOrigin;
  replayedFromId?: string;
  httpMeta?: HttpExchangeMeta;
  timestamp?: number;
}

export interface CorrelatorResult {
  exchange: RpcExchange;
  isNew: boolean;
  toolsListResult?: unknown;
  clientInfo?: PeerInfo;
  serverInfo?: PeerInfo;
}

interface PendingEntry {
  exchange: RpcExchange;
  startedHrMs: number;
}

function makePendingKey(requestDirection: Direction, id: JsonRpcId): string {
  return `${requestDirection}:${typeof id}:${String(id)}`;
}

function oppositeDirection(direction: Direction): Direction {
  return direction === 'client->server' ? 'server->client' : 'client->server';
}

export class RpcCorrelator {
  private pending = new Map<string, PendingEntry>();

  constructor(private readonly estimator: TokenEstimator) {}

  clear(): void {
    this.pending.clear();
  }

  ingest(msg: JsonRpcMessage, ctx: IngestContext): CorrelatorResult | null {
    const now = ctx.timestamp ?? Date.now();
    const origin: ExchangeOrigin = ctx.origin ?? 'live';

    if (isJsonRpcRequest(msg)) {
      const counts = this.estimator.countJson(msg);
      const semantic = extractMcpSemanticMeta(msg);
      const exchange: RpcExchange = {
        id: randomUUID(),
        rpcId: msg.id ?? null,
        method: msg.method,
        category: categorizeMethod(msg.method),
        direction: ctx.direction,
        status: 'pending',
        origin,
        replayedFromId: ctx.replayedFromId,
        toolName: semantic.toolName,
        resourceUri: semantic.resourceUri,
        promptName: semantic.promptName,
        startedAt: now,
        request: msg,
        requestBytes: counts.bytes,
        responseBytes: 0,
        requestTokens: counts.tokens,
        responseTokens: 0,
        totalTokens: counts.tokens,
        httpMeta: ctx.httpMeta,
        bloatAlertIds: [],
      };

      const key = makePendingKey(ctx.direction, msg.id ?? null);
      this.pending.set(key, {
        exchange,
        startedHrMs: performance.now(),
      });

      let clientInfo: PeerInfo | undefined;
      if (msg.method === 'initialize' && isRecord(msg.params)) {
        const ci = isRecord(msg.params.clientInfo) ? msg.params.clientInfo : undefined;
        clientInfo = {
          name: typeof ci?.name === 'string' ? ci.name : undefined,
          version: typeof ci?.version === 'string' ? ci.version : undefined,
          protocolVersion:
            typeof msg.params.protocolVersion === 'string' ? msg.params.protocolVersion : undefined,
        };
      }

      return { exchange, isNew: true, clientInfo };
    }

    if (isJsonRpcNotification(msg)) {
      const counts = this.estimator.countJson(msg);
      const semantic = extractMcpSemanticMeta(msg);
      const exchange: RpcExchange = {
        id: randomUUID(),
        method: msg.method,
        category: categorizeMethod(msg.method),
        direction: ctx.direction,
        status: 'notification',
        origin,
        toolName: semantic.toolName,
        resourceUri: semantic.resourceUri,
        promptName: semantic.promptName,
        startedAt: now,
        completedAt: now,
        request: msg,
        requestBytes: counts.bytes,
        responseBytes: 0,
        requestTokens: counts.tokens,
        responseTokens: 0,
        totalTokens: counts.tokens,
        hasBinaryBlob: detectBinaryBlob(msg.params),
        httpMeta: ctx.httpMeta,
        bloatAlertIds: [],
      };
      return { exchange, isNew: true };
    }

    if (isJsonRpcResponse(msg)) {
      const reqDir = oppositeDirection(ctx.direction);
      const key = makePendingKey(reqDir, msg.id);
      const pendingEntry = this.pending.get(key);
      const counts = this.estimator.countJson(msg);
      const hasBinaryBlob = detectBinaryBlob(msg.result);

      if (pendingEntry) {
        this.pending.delete(key);
        const exchange = pendingEntry.exchange;
        const latencyMs = Number(Math.max(0, performance.now() - pendingEntry.startedHrMs).toFixed(2));

        exchange.completedAt = now;
        exchange.latencyMs = latencyMs;
        exchange.response = msg;
        exchange.responseBytes = counts.bytes;
        exchange.responseTokens = counts.tokens;
        exchange.totalTokens = exchange.requestTokens + counts.tokens;
        exchange.hasBinaryBlob = hasBinaryBlob;

        if (ctx.httpMeta) {
          exchange.httpMeta = {
            ...exchange.httpMeta,
            ...ctx.httpMeta,
            requestHeaders: exchange.httpMeta?.requestHeaders ?? ctx.httpMeta.requestHeaders,
          };
        }

        if (msg.error) {
          exchange.status = 'error';
          exchange.errorCode = msg.error.code;
          exchange.errorMessage = msg.error.message;
        } else {
          const toolErr = extractToolError(msg);
          if (toolErr.isToolError) {
            exchange.status = 'tool_error';
            exchange.errorMessage = toolErr.message;
          } else {
            exchange.status = 'ok';
          }
        }

        let toolsListResult: unknown;
        let serverInfo: PeerInfo | undefined;

        if (exchange.method === 'tools/list' && !msg.error && msg.result !== undefined) {
          toolsListResult = msg.result;
        }
        if (exchange.method === 'initialize' && !msg.error && isRecord(msg.result)) {
          const si = isRecord(msg.result.serverInfo) ? msg.result.serverInfo : undefined;
          serverInfo = {
            name: typeof si?.name === 'string' ? si.name : undefined,
            version: typeof si?.version === 'string' ? si.version : undefined,
            protocolVersion:
              typeof msg.result.protocolVersion === 'string' ? msg.result.protocolVersion : undefined,
          };
        }

        return {
          exchange,
          isNew: false,
          toolsListResult,
          serverInfo,
        };
      }

      // Orphan response (e.g., proxy attached mid-flight)
      const toolErr = extractToolError(msg);
      const exchange: RpcExchange = {
        id: randomUUID(),
        rpcId: msg.id,
        method: '(unmatched response)',
        category: 'other',
        direction: reqDir,
        status: msg.error ? 'error' : toolErr.isToolError ? 'tool_error' : 'ok',
        origin,
        startedAt: now,
        completedAt: now,
        request: null,
        response: msg,
        errorCode: msg.error?.code,
        errorMessage: msg.error?.message ?? toolErr.message,
        requestBytes: 0,
        responseBytes: counts.bytes,
        requestTokens: 0,
        responseTokens: counts.tokens,
        totalTokens: counts.tokens,
        hasBinaryBlob,
        httpMeta: ctx.httpMeta,
        bloatAlertIds: [],
      };
      return { exchange, isNew: true };
    }

    return null;
  }
}
