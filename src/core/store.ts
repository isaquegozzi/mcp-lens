import { randomUUID } from 'node:crypto';
import {
  DEFAULT_BLOAT_THRESHOLDS,
  type BloatAlert,
  type BloatThresholds,
  type JsonRpcMessage,
  type LogEntry,
  type RpcExchange,
  type SessionMeta,
  type SessionMetrics,
  type SessionSnapshot,
  type ToolSchemaCost,
  type TraceExportV1,
  type TransportMode,
  type WsServerEvent,
} from '../shared/types.js';
import { redactSecretsDeep } from '../shared/redact.js';
import { RpcCorrelator, type IngestContext } from './correlator.js';
import { isRecord, parseJsonRpcPayload } from './jsonrpc.js';
import { analyzeToolSchemas, evaluateSessionProfile } from './profiler.js';
import { TokenEstimator } from './tokenizer.js';

export type StoreListener = (event: WsServerEvent) => void;

export interface TraceStoreOptions {
  mode: TransportMode;
  target: string;
  canReplay?: boolean;
  maxExchanges?: number;
  maxLogs?: number;
  redact?: boolean;
  thresholds?: Partial<BloatThresholds>;
  tokenizerMode?: 'o200k_base' | 'heuristic';
}

export const PACKAGE_VERSION = '0.1.0';

export class TraceStore {
  private readonly estimator: TokenEstimator;
  private readonly correlator: RpcCorrelator;
  private readonly maxExchanges: number;
  private readonly maxLogs: number;
  private readonly redact: boolean;
  private readonly listeners = new Set<StoreListener>();

  private meta: SessionMeta;
  private thresholds: BloatThresholds;
  private exchanges: RpcExchange[] = [];
  private exchangeById = new Map<string, RpcExchange>();
  private logs: LogEntry[] = [];
  private toolSchemas: ToolSchemaCost[] = [];
  private alerts: BloatAlert[] = [];
  private metrics: SessionMetrics;

  constructor(options: TraceStoreOptions) {
    this.estimator = new TokenEstimator(options.tokenizerMode ?? 'o200k_base');
    this.correlator = new RpcCorrelator(this.estimator);
    this.maxExchanges = options.maxExchanges ?? 2000;
    this.maxLogs = options.maxLogs ?? 1000;
    this.redact = options.redact ?? true;

    this.thresholds = {
      ...DEFAULT_BLOAT_THRESHOLDS,
      ...options.thresholds,
    };

    this.meta = {
      sessionId: randomUUID(),
      mode: options.mode,
      target: options.target,
      startedAt: Date.now(),
      connected: options.mode !== 'inspect',
      canReplay: options.canReplay ?? false,
      tokenizer: this.estimator.mode,
    };

    this.metrics = evaluateSessionProfile([], [], this.thresholds).metrics;
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: WsServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate broken subscriber callbacks from proxy traffic
      }
    }
  }

  updateMeta(patch: Partial<SessionMeta>): SessionMeta {
    this.meta = {
      ...this.meta,
      ...patch,
    };
    this.emit({ type: 'meta:update', payload: this.meta });
    return this.meta;
  }

  getMeta(): SessionMeta {
    return this.meta;
  }

  getThresholds(): BloatThresholds {
    return this.thresholds;
  }

  updateThresholds(patch: Partial<BloatThresholds>): BloatThresholds {
    this.thresholds = {
      ...this.thresholds,
      ...patch,
    };
    this.recomputeProfile();
    this.emit({ type: 'thresholds:update', payload: this.thresholds });
    return this.thresholds;
  }

  ingestRaw(raw: string, ctx: IngestContext): RpcExchange[] {
    const messages = parseJsonRpcPayload(raw);
    const touched: RpcExchange[] = [];
    for (const msg of messages) {
      const ex = this.ingestMessage(msg, ctx);
      if (ex) touched.push(ex);
    }
    return touched;
  }

  ingestMessage(msg: JsonRpcMessage, ctx: IngestContext): RpcExchange | null {
    const safeMsg = this.redact ? redactSecretsDeep(msg, true) : msg;
    const result = this.correlator.ingest(safeMsg, ctx);
    if (!result) return null;

    if (result.isNew) {
      this.exchanges.push(result.exchange);
      this.exchangeById.set(result.exchange.id, result.exchange);
      while (this.exchanges.length > this.maxExchanges) {
        const dropped = this.exchanges.shift();
        if (dropped) this.exchangeById.delete(dropped.id);
      }
    }

    if (result.clientInfo) {
      this.updateMeta({ clientInfo: result.clientInfo });
    }
    if (result.serverInfo) {
      this.updateMeta({ serverInfo: result.serverInfo });
    }
    if (result.toolsListResult !== undefined) {
      this.toolSchemas = analyzeToolSchemas(result.toolsListResult, this.estimator, this.thresholds);
    }

    this.recomputeProfile();

    // Ensure the emitted exchange already carries attached bloatAlertIds
    this.emit({ type: 'exchange:upsert', payload: result.exchange });
    return result.exchange;
  }

  addLog(source: LogEntry['source'], level: LogEntry['level'], message: string): LogEntry {
    const entry: LogEntry = {
      id: randomUUID(),
      timestamp: Date.now(),
      source,
      level,
      message,
    };
    this.logs.push(entry);
    while (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }
    this.emit({ type: 'log:add', payload: entry });
    return entry;
  }

  getExchange(id: string): RpcExchange | undefined {
    return this.exchangeById.get(id);
  }

  clear(): SessionSnapshot {
    this.correlator.clear();
    this.exchanges = [];
    this.exchangeById.clear();
    this.logs = [];
    this.toolSchemas = [];
    this.alerts = [];
    this.recomputeProfile(false);
    const snapshot = this.getSnapshot();
    this.emit({ type: 'cleared', payload: snapshot });
    return snapshot;
  }

  private recomputeProfile(broadcast = true): void {
    const evalResult = evaluateSessionProfile(this.exchanges, this.toolSchemas, this.thresholds);
    this.metrics = evalResult.metrics;
    this.toolSchemas = evalResult.toolSchemas;
    this.alerts = evalResult.alerts;

    for (const ex of this.exchanges) {
      ex.bloatAlertIds = evalResult.exchangeAlertMap.get(ex.id) ?? [];
    }

    if (broadcast) {
      this.emit({
        type: 'profile:update',
        payload: {
          metrics: this.metrics,
          toolSchemas: this.toolSchemas,
          alerts: this.alerts,
        },
      });
    }
  }

  getSnapshot(): SessionSnapshot {
    return {
      meta: this.meta,
      thresholds: this.thresholds,
      metrics: this.metrics,
      toolSchemas: this.toolSchemas,
      alerts: this.alerts,
      exchanges: this.exchanges,
      logs: this.logs,
    };
  }

  exportTrace(): TraceExportV1 {
    return {
      format: 'mcp-lens-trace-v1',
      exportedAt: new Date().toISOString(),
      version: PACKAGE_VERSION,
      snapshot: this.getSnapshot(),
    };
  }

  importTrace(input: unknown): SessionSnapshot {
    if (!isRecord(input) || input.format !== 'mcp-lens-trace-v1' || !isRecord(input.snapshot)) {
      throw new Error('Invalid trace file: expected format "mcp-lens-trace-v1"');
    }
    const snap = input.snapshot as unknown as SessionSnapshot;
    if (!Array.isArray(snap.exchanges) || !isRecord(snap.meta)) {
      throw new Error('Invalid trace snapshot: missing exchanges or meta');
    }

    this.correlator.clear();
    this.exchanges = snap.exchanges.slice(-this.maxExchanges);
    this.exchangeById.clear();
    for (const ex of this.exchanges) {
      this.exchangeById.set(ex.id, ex);
    }
    this.logs = Array.isArray(snap.logs) ? snap.logs.slice(-this.maxLogs) : [];
    this.toolSchemas = Array.isArray(snap.toolSchemas) ? snap.toolSchemas : [];
    if (isRecord(snap.thresholds)) {
      this.thresholds = {
        ...DEFAULT_BLOAT_THRESHOLDS,
        ...(snap.thresholds as Partial<BloatThresholds>),
      };
    }
    this.meta = {
      ...snap.meta,
      mode: this.meta.canReplay ? this.meta.mode : 'inspect',
      connected: this.meta.canReplay ? this.meta.connected : false,
      canReplay: this.meta.canReplay,
      uiUrl: this.meta.uiUrl,
      proxyUrl: this.meta.proxyUrl,
    };

    this.recomputeProfile(false);
    const snapshot = this.getSnapshot();
    this.emit({ type: 'snapshot', payload: snapshot });
    return snapshot;
  }
}
