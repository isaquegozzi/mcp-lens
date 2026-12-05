import type {
  BloatAlert,
  BloatThresholds,
  RpcExchange,
  SessionMetrics,
  ToolCallSummary,
  ToolSchemaCost,
} from '../shared/types.js';
import { isRecord } from './jsonrpc.js';
import type { TokenEstimator } from './tokenizer.js';

export function analyzeToolSchemas(
  toolsListResult: unknown,
  estimator: TokenEstimator,
  thresholds: BloatThresholds,
): ToolSchemaCost[] {
  if (!isRecord(toolsListResult) || !Array.isArray(toolsListResult.tools)) {
    return [];
  }

  const rawItems: Array<{
    name: string;
    description: string;
    tokens: number;
    bytes: number;
    descriptionTokens: number;
    schemaTokens: number;
    parameterCount: number;
  }> = [];

  for (const item of toolsListResult.tools) {
    if (!isRecord(item) || typeof item.name !== 'string') continue;
    const description = typeof item.description === 'string' ? item.description : '';
    const fullCount = estimator.countJson(item);
    const descriptionTokens = description ? estimator.countText(description) : 0;
    const schemaTokens = item.inputSchema ? estimator.countJson(item.inputSchema).tokens : 0;

    let parameterCount = 0;
    if (isRecord(item.inputSchema) && isRecord(item.inputSchema.properties)) {
      parameterCount = Object.keys(item.inputSchema.properties).length;
    }

    rawItems.push({
      name: item.name,
      description,
      tokens: fullCount.tokens,
      bytes: fullCount.bytes,
      descriptionTokens,
      schemaTokens,
      parameterCount,
    });
  }

  const totalTokens = rawItems.reduce((sum, t) => sum + t.tokens, 0);

  return rawItems
    .map((item): ToolSchemaCost => {
      const severity: ToolSchemaCost['severity'] =
        item.tokens >= thresholds.toolSchemaCritical
          ? 'critical'
          : item.tokens >= thresholds.toolSchemaWarning
            ? 'warning'
            : 'ok';

      return {
        ...item,
        sharePercent: totalTokens > 0 ? Number(((item.tokens / totalTokens) * 100).toFixed(1)) : 0,
        severity,
      };
    })
    .sort((a, b) => b.tokens - a.tokens);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(1));
}

export interface ProfileEvaluationResult {
  metrics: SessionMetrics;
  toolSchemas: ToolSchemaCost[];
  alerts: BloatAlert[];
  exchangeAlertMap: Map<string, string[]>;
}

export function evaluateSessionProfile(
  exchanges: RpcExchange[],
  rawToolSchemas: ToolSchemaCost[],
  thresholds: BloatThresholds,
): ProfileEvaluationResult {
  const alerts: BloatAlert[] = [];
  const exchangeAlertMap = new Map<string, string[]>();

  const attachAlert = (exchangeId: string | undefined, alertId: string): void => {
    if (!exchangeId) return;
    const list = exchangeAlertMap.get(exchangeId) ?? [];
    list.push(alertId);
    exchangeAlertMap.set(exchangeId, list);
  };

  // Re-evaluate schema severities against current thresholds
  const totalSchemaTokens = rawToolSchemas.reduce((sum, t) => sum + t.tokens, 0);
  const toolSchemas: ToolSchemaCost[] = rawToolSchemas.map((tool) => ({
    ...tool,
    sharePercent:
      totalSchemaTokens > 0 ? Number(((tool.tokens / totalSchemaTokens) * 100).toFixed(1)) : 0,
    severity:
      tool.tokens >= thresholds.toolSchemaCritical
        ? 'critical'
        : tool.tokens >= thresholds.toolSchemaWarning
          ? 'warning'
          : 'ok',
  }));

  // 1. Total schema overhead alert
  if (totalSchemaTokens >= thresholds.totalSchemaWarning) {
    const critical = totalSchemaTokens >= thresholds.totalSchemaCritical;
    const budgetPct = ((totalSchemaTokens / thresholds.contextWindowBudget) * 100).toFixed(1);
    alerts.push({
      id: 'alert:total-schema-overhead',
      code: 'TOTAL_SCHEMA_OVERHEAD',
      severity: critical ? 'critical' : 'warning',
      title: `High tool schema overhead (${totalSchemaTokens.toLocaleString()} tokens)`,
      detail: `${toolSchemas.length} registered tools consume ~${budgetPct}% of a ${(thresholds.contextWindowBudget / 1000).toFixed(0)}k context window before the first prompt.`,
      hint: 'Trim verbose tool descriptions, split rarely used tools into separate MCP servers, or consolidate overlapping tools.',
      tokens: totalSchemaTokens,
      timestamp: Date.now(),
    });
  }

  // 2. Per-tool schema bloat alerts
  for (const tool of toolSchemas) {
    if (tool.tokens >= thresholds.toolSchemaWarning) {
      const critical = tool.tokens >= thresholds.toolSchemaCritical;
      alerts.push({
        id: `alert:tool-schema:${tool.name}`,
        code: 'TOOL_SCHEMA_BLOAT',
        severity: critical ? 'critical' : 'warning',
        title: `Bloated tool definition: ${tool.name} (${tool.tokens.toLocaleString()} tokens)`,
        detail: `Description uses ${tool.descriptionTokens} tokens and inputSchema (${tool.parameterCount} params) uses ${tool.schemaTokens} tokens (${tool.sharePercent}% of total schema footprint).`,
        hint: 'Shorten parameter descriptions, remove redundant examples from JSON Schema, or simplify deeply nested enums.',
        tokens: tool.tokens,
        toolName: tool.name,
        timestamp: Date.now(),
      });
    }
  }

  // 3. Exchange-level metrics & alerts
  let pendingCount = 0;
  let errorCount = 0;
  let toolErrorCount = 0;
  let notificationCount = 0;
  let requestTokensTotal = 0;
  let responseTokensTotal = 0;
  let dynamicContextTokens = 0;
  const latencies: number[] = [];

  const toolStats = new Map<
    string,
    { calls: number; errors: number; totalLatencyMs: number; completedCalls: number; totalTokens: number }
  >();

  for (const ex of exchanges) {
    if (ex.status === 'pending') pendingCount += 1;
    else if (ex.status === 'error') errorCount += 1;
    else if (ex.status === 'tool_error') toolErrorCount += 1;
    else if (ex.status === 'notification') notificationCount += 1;

    requestTokensTotal += ex.requestTokens;
    responseTokensTotal += ex.responseTokens;

    // Avoid double-counting tools/list payload when schemaTokens already captures it
    if (ex.method !== 'tools/list' || totalSchemaTokens === 0) {
      dynamicContextTokens += ex.requestTokens + ex.responseTokens;
    } else {
      dynamicContextTokens += ex.requestTokens;
    }

    if (typeof ex.latencyMs === 'number') {
      latencies.push(ex.latencyMs);
    }

    if (ex.method === 'tools/call' && ex.toolName) {
      const cur = toolStats.get(ex.toolName) ?? {
        calls: 0,
        errors: 0,
        totalLatencyMs: 0,
        completedCalls: 0,
        totalTokens: 0,
      };
      cur.calls += 1;
      if (ex.status === 'error' || ex.status === 'tool_error') {
        cur.errors += 1;
      }
      if (typeof ex.latencyMs === 'number') {
        cur.totalLatencyMs += ex.latencyMs;
        cur.completedCalls += 1;
      }
      cur.totalTokens += ex.totalTokens;
      toolStats.set(ex.toolName, cur);
    }

    // Response payload bloat (skip tools/list since schema alerts cover it specifically)
    if (ex.method !== 'tools/list' && ex.responseTokens >= thresholds.responseTokensWarning) {
      const critical = ex.responseTokens >= thresholds.responseTokensCritical;
      const alertId = `alert:response-bloat:${ex.id}`;
      alerts.push({
        id: alertId,
        code: 'RESPONSE_PAYLOAD_BLOAT',
        severity: critical ? 'critical' : 'warning',
        title: `Large response from ${ex.toolName ?? ex.method} (${ex.responseTokens.toLocaleString()} tokens)`,
        detail: `Returned ${(ex.responseBytes / 1024).toFixed(1)} KB (~${ex.responseTokens.toLocaleString()} tokens) in a single MCP call.`,
        hint: 'Add pagination, field projection, or server-side truncation so raw dumps do not crowd out conversation context.',
        tokens: ex.responseTokens,
        toolName: ex.toolName,
        exchangeId: ex.id,
        timestamp: ex.completedAt ?? ex.startedAt,
      });
      attachAlert(ex.id, alertId);
    }

    // Base64 binary blob in response
    if (ex.hasBinaryBlob) {
      const alertId = `alert:binary-blob:${ex.id}`;
      alerts.push({
        id: alertId,
        code: 'BASE64_BLOB_IN_CONTEXT',
        severity: 'warning',
        title: `Binary/base64 blob returned by ${ex.toolName ?? ex.method}`,
        detail: `Payload (${(ex.responseBytes / 1024).toFixed(1)} KB) embeds binary/base64 data directly in MCP content.`,
        hint: 'Consider returning a resource URI or compressed thumbnail instead of inlining large base64 blobs.',
        tokens: ex.responseTokens,
        toolName: ex.toolName,
        exchangeId: ex.id,
        timestamp: ex.completedAt ?? ex.startedAt,
      });
      attachAlert(ex.id, alertId);
    }

    // High latency alert
    if (typeof ex.latencyMs === 'number' && ex.latencyMs >= thresholds.latencyWarningMs) {
      const critical = ex.latencyMs >= thresholds.latencyCriticalMs;
      const alertId = `alert:high-latency:${ex.id}`;
      alerts.push({
        id: alertId,
        code: 'HIGH_LATENCY',
        severity: critical ? 'critical' : 'warning',
        title: `Slow MCP call: ${ex.toolName ?? ex.method} (${Math.round(ex.latencyMs)} ms)`,
        detail: `Call took ${ex.latencyMs.toFixed(1)} ms to complete, slowing down agent turn latency.`,
        hint: 'Profile upstream I/O, add caching, or emit notifications/progress for long-running operations.',
        latencyMs: ex.latencyMs,
        toolName: ex.toolName,
        exchangeId: ex.id,
        timestamp: ex.completedAt ?? ex.startedAt,
      });
      attachAlert(ex.id, alertId);
    }
  }

  // 4. Repeated tool errors
  const topToolsByCalls: ToolCallSummary[] = [];
  for (const [name, stat] of toolStats.entries()) {
    topToolsByCalls.push({
      name,
      calls: stat.calls,
      errors: stat.errors,
      avgLatencyMs:
        stat.completedCalls > 0 ? Number((stat.totalLatencyMs / stat.completedCalls).toFixed(1)) : 0,
      totalTokens: stat.totalTokens,
    });

    if (stat.errors >= 2) {
      alerts.push({
        id: `alert:repeated-errors:${name}`,
        code: 'REPEATED_ERRORS',
        severity: stat.errors >= 4 ? 'critical' : 'warning',
        title: `Repeated failures in tool ${name} (${stat.errors}/${stat.calls} failed)`,
        detail: `Tool "${name}" failed ${stat.errors} times in this session, causing wasted retry loops and tokens.`,
        hint: 'Check input validation, improve error messages returned to the model, or inspect server stderr logs.',
        toolName: name,
        timestamp: Date.now(),
      });
    }
  }

  topToolsByCalls.sort((a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls);

  // Sort alerts: critical -> warning -> info, then by tokens/timestamp desc
  const severityOrder: Record<BloatAlert['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  alerts.sort(
    (a, b) =>
      severityOrder[a.severity] - severityOrder[b.severity] ||
      (b.tokens ?? 0) - (a.tokens ?? 0) ||
      b.timestamp - a.timestamp,
  );

  latencies.sort((a, b) => a - b);
  const avgLatencyMs =
    latencies.length > 0
      ? Number((latencies.reduce((s, v) => s + v, 0) / latencies.length).toFixed(1))
      : 0;

  const cumulativeContextTokens = totalSchemaTokens + dynamicContextTokens;
  const contextBudgetPercent =
    thresholds.contextWindowBudget > 0
      ? Number(((cumulativeContextTokens / thresholds.contextWindowBudget) * 100).toFixed(2))
      : 0;

  const metrics: SessionMetrics = {
    totalExchanges: exchanges.length,
    pendingCount,
    errorCount,
    toolErrorCount,
    notificationCount,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    avgLatencyMs,
    schemaTokens: totalSchemaTokens,
    toolCount: toolSchemas.length,
    requestTokensTotal,
    responseTokensTotal,
    cumulativeContextTokens,
    contextBudgetPercent,
    alertCount: alerts.length,
    criticalAlertCount: alerts.filter((a) => a.severity === 'critical').length,
    topToolsByCalls: topToolsByCalls.slice(0, 12),
  };

  return {
    metrics,
    toolSchemas,
    alerts,
    exchangeAlertMap,
  };
}
