export type TransportMode = 'stdio' | 'http' | 'inspect' | 'demo';

export type Direction = 'client->server' | 'server->client';

export type ExchangeStatus = 'pending' | 'ok' | 'error' | 'tool_error' | 'notification';

export type ExchangeOrigin = 'live' | 'replay';

export type McpCategory =
  | 'tools'
  | 'resources'
  | 'prompts'
  | 'lifecycle'
  | 'logging'
  | 'sampling'
  | 'roots'
  | 'completion'
  | 'other';

export type JsonRpcId = string | number | null;

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse;

export interface HttpExchangeMeta {
  method: string;
  path: string;
  statusCode?: number;
  contentType?: string;
  sessionId?: string;
  protocolVersion?: string;
  isSse?: boolean;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
}

export interface RpcExchange {
  id: string;
  rpcId?: JsonRpcId;
  method: string;
  category: McpCategory;
  direction: Direction;
  status: ExchangeStatus;
  origin: ExchangeOrigin;
  replayedFromId?: string;
  toolName?: string;
  resourceUri?: string;
  promptName?: string;
  startedAt: number;
  completedAt?: number;
  latencyMs?: number;
  request: unknown;
  response?: unknown;
  errorCode?: number;
  errorMessage?: string;
  requestBytes: number;
  responseBytes: number;
  requestTokens: number;
  responseTokens: number;
  totalTokens: number;
  hasBinaryBlob?: boolean;
  httpMeta?: HttpExchangeMeta;
  bloatAlertIds: string[];
}

export type BloatSeverity = 'info' | 'warning' | 'critical';

export type BloatAlertCode =
  | 'TOOL_SCHEMA_BLOAT'
  | 'TOTAL_SCHEMA_OVERHEAD'
  | 'RESPONSE_PAYLOAD_BLOAT'
  | 'BASE64_BLOB_IN_CONTEXT'
  | 'HIGH_LATENCY'
  | 'REPEATED_ERRORS';

export interface ToolSchemaCost {
  name: string;
  description: string;
  tokens: number;
  bytes: number;
  descriptionTokens: number;
  schemaTokens: number;
  sharePercent: number;
  parameterCount: number;
  severity: 'ok' | 'warning' | 'critical';
}

export interface BloatAlert {
  id: string;
  code: BloatAlertCode;
  severity: BloatSeverity;
  title: string;
  detail: string;
  hint: string;
  tokens?: number;
  latencyMs?: number;
  toolName?: string;
  exchangeId?: string;
  timestamp: number;
}

export interface BloatThresholds {
  toolSchemaWarning: number;
  toolSchemaCritical: number;
  totalSchemaWarning: number;
  totalSchemaCritical: number;
  responseTokensWarning: number;
  responseTokensCritical: number;
  latencyWarningMs: number;
  latencyCriticalMs: number;
  contextWindowBudget: number;
}

export const DEFAULT_BLOAT_THRESHOLDS: BloatThresholds = {
  toolSchemaWarning: 500,
  toolSchemaCritical: 1200,
  totalSchemaWarning: 8000,
  totalSchemaCritical: 20000,
  responseTokensWarning: 2000,
  responseTokensCritical: 8000,
  latencyWarningMs: 2000,
  latencyCriticalMs: 10000,
  contextWindowBudget: 200000,
};

export interface LogEntry {
  id: string;
  timestamp: number;
  source: 'stderr' | 'transport' | 'proxy' | 'system';
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface PeerInfo {
  name?: string;
  version?: string;
  protocolVersion?: string;
}

export interface SessionMeta {
  sessionId: string;
  mode: TransportMode;
  target: string;
  startedAt: number;
  connected: boolean;
  canReplay: boolean;
  serverInfo?: PeerInfo;
  clientInfo?: PeerInfo;
  proxyUrl?: string;
  uiUrl?: string;
  tokenizer: 'o200k_base' | 'heuristic';
}

export interface ToolCallSummary {
  name: string;
  calls: number;
  errors: number;
  avgLatencyMs: number;
  totalTokens: number;
}

export interface SessionMetrics {
  totalExchanges: number;
  pendingCount: number;
  errorCount: number;
  toolErrorCount: number;
  notificationCount: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgLatencyMs: number;
  schemaTokens: number;
  toolCount: number;
  requestTokensTotal: number;
  responseTokensTotal: number;
  cumulativeContextTokens: number;
  contextBudgetPercent: number;
  alertCount: number;
  criticalAlertCount: number;
  topToolsByCalls: ToolCallSummary[];
}

export interface SessionSnapshot {
  meta: SessionMeta;
  thresholds: BloatThresholds;
  metrics: SessionMetrics;
  toolSchemas: ToolSchemaCost[];
  alerts: BloatAlert[];
  exchanges: RpcExchange[];
  logs: LogEntry[];
}

export interface TraceExportV1 {
  format: 'mcp-lens-trace-v1';
  exportedAt: string;
  version: string;
  snapshot: SessionSnapshot;
}

export type WsServerEvent =
  | { type: 'snapshot'; payload: SessionSnapshot }
  | { type: 'exchange:upsert'; payload: RpcExchange }
  | { type: 'log:add'; payload: LogEntry }
  | {
      type: 'profile:update';
      payload: {
        metrics: SessionMetrics;
        toolSchemas: ToolSchemaCost[];
        alerts: BloatAlert[];
      };
    }
  | { type: 'meta:update'; payload: SessionMeta }
  | { type: 'thresholds:update'; payload: BloatThresholds }
  | { type: 'cleared'; payload: SessionSnapshot };

export interface ReplayRequestPayload {
  exchangeId?: string;
  method: string;
  params?: unknown;
  targetPath?: string;
}

export interface ReplayResponsePayload {
  ok: boolean;
  exchange?: RpcExchange;
  error?: string;
}
