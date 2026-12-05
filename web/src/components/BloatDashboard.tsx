import { AlertTriangle, ExternalLink, Flame, SlidersHorizontal } from 'lucide-react';
import type {
  BloatAlert,
  BloatThresholds,
  RpcExchange,
  SessionMetrics,
  ToolSchemaCost,
} from '../../../src/shared/types.js';
import { formatBytes, formatLatency, formatTokens } from '../lib/format.js';

interface BloatDashboardProps {
  metrics: SessionMetrics;
  thresholds: BloatThresholds;
  toolSchemas: ToolSchemaCost[];
  alerts: BloatAlert[];
  exchanges: RpcExchange[];
  onInspectExchange: (id: string) => void;
  onUpdateThresholds: (patch: Partial<BloatThresholds>) => void;
}

const CONTEXT_PRESETS = [
  { label: '128k', value: 128000 },
  { label: '200k', value: 200000 },
  { label: '1M', value: 1000000 },
];

export function BloatDashboard({
  metrics,
  thresholds,
  toolSchemas,
  alerts,
  exchanges,
  onInspectExchange,
  onUpdateThresholds,
}: BloatDashboardProps) {
  const maxSchemaTokens = Math.max(1, ...toolSchemas.map((t) => t.tokens));

  const heaviestResponses = exchanges
    .filter((ex) => ex.method !== 'tools/list' && ex.responseTokens > 0)
    .slice()
    .sort((a, b) => b.responseTokens - a.responseTokens)
    .slice(0, 8);

  const schemaPct = Math.min(100, (metrics.schemaTokens / thresholds.contextWindowBudget) * 100);
  const dynamicTokens = Math.max(0, metrics.cumulativeContextTokens - metrics.schemaTokens);
  const dynamicPct = Math.min(100 - schemaPct, (dynamicTokens / thresholds.contextWindowBudget) * 100);

  return (
    <div className="h-full overflow-auto p-4 flex flex-col gap-4">
      {/* Context Window Footprint Bar */}
      <section
        className="rounded-xl border p-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Context Window Footprint</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Static MCP tool schemas + dynamic tool call &amp; response payloads accumulated in this session.
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <SlidersHorizontal className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
            <span style={{ color: 'var(--text-secondary)' }}>Window:</span>
            {CONTEXT_PRESETS.map((preset) => {
              const active = thresholds.contextWindowBudget === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onUpdateThresholds({ contextWindowBudget: preset.value })}
                  className="px-2 py-0.5 rounded border font-mono-code text-[11px] cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Stacked Progress Bar */}
        <div
          className="h-3.5 rounded-full overflow-hidden flex mt-3"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          <div
            style={{ width: `${Math.max(schemaPct, metrics.schemaTokens > 0 ? 1.5 : 0)}%`, backgroundColor: 'var(--purple)' }}
            title={`Static tool schemas: ${metrics.schemaTokens.toLocaleString()} tokens`}
          />
          <div
            style={{ width: `${Math.max(dynamicPct, dynamicTokens > 0 ? 1.5 : 0)}%`, backgroundColor: 'var(--accent)' }}
            title={`Dynamic call/response traffic: ${dynamicTokens.toLocaleString()} tokens`}
          />
        </div>

        <div className="flex flex-wrap items-center gap-5 mt-2.5 text-xs font-mono-code">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: 'var(--purple)' }} />
            Schemas: <strong>{formatTokens(metrics.schemaTokens)}</strong> ({schemaPct.toFixed(1)}%)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: 'var(--accent)' }} />
            Traffic: <strong>{formatTokens(dynamicTokens)}</strong> ({dynamicPct.toFixed(1)}%)
          </span>
          <span style={{ color: 'var(--text-secondary)' }}>
            Total: <strong style={{ color: 'var(--text-primary)' }}>{formatTokens(metrics.cumulativeContextTokens)}</strong> /{' '}
            {formatTokens(thresholds.contextWindowBudget)} ({metrics.contextBudgetPercent.toFixed(2)}%)
          </span>
        </div>
      </section>

      {/* Two Columns: Tool Schemas Breakdown & Heaviest Responses */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Per-tool schema cost */}
        <section
          className="rounded-xl border p-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">Tool Schema Cost (tools/list)</h2>
            <span className="font-mono-code text-xs" style={{ color: 'var(--text-secondary)' }}>
              {formatTokens(metrics.schemaTokens)} tok total
            </span>
          </div>

          {toolSchemas.length === 0 ? (
            <div className="text-xs py-6 text-center" style={{ color: 'var(--text-secondary)' }}>
              Waiting for a <code className="font-mono-code">tools/list</code> response…
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {toolSchemas.map((tool) => {
                const descWidth = (tool.descriptionTokens / maxSchemaTokens) * 100;
                const schemaWidth = (tool.schemaTokens / maxSchemaTokens) * 100;
                const sevColor =
                  tool.severity === 'critical'
                    ? 'var(--danger)'
                    : tool.severity === 'warning'
                      ? 'var(--warn)'
                      : 'var(--accent)';

                return (
                  <div key={tool.name} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono-code font-medium truncate">{tool.name}</span>
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {tool.parameterCount} params
                        </span>
                      </div>
                      <div className="font-mono-code text-xs shrink-0 flex items-center gap-2">
                        <span style={{ color: sevColor }} className="font-semibold">
                          {tool.tokens.toLocaleString()} tok
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>({tool.sharePercent}%)</span>
                      </div>
                    </div>
                    <div
                      className="h-2 rounded-full overflow-hidden flex"
                      style={{ backgroundColor: 'var(--bg-elevated)' }}
                    >
                      <div
                        style={{ width: `${Math.max(descWidth, 1)}%`, backgroundColor: sevColor }}
                        title={`Description: ${tool.descriptionTokens} tokens`}
                      />
                      <div
                        style={{
                          width: `${Math.max(schemaWidth, 1)}%`,
                          backgroundColor: 'var(--purple)',
                          opacity: 0.85,
                        }}
                        title={`inputSchema: ${tool.schemaTokens} tokens`}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono-code" style={{ color: 'var(--text-muted)' }}>
                      <span>
                        desc {tool.descriptionTokens} tok · schema {tool.schemaTokens} tok
                      </span>
                      <span>{formatBytes(tool.bytes)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Heaviest Responses & Tool Call Summary */}
        <section
          className="rounded-xl border p-4 flex flex-col gap-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <h2 className="text-sm font-semibold mb-2.5">Heaviest Responses</h2>
            {heaviestResponses.length === 0 ? (
              <div className="text-xs py-4 text-center" style={{ color: 'var(--text-secondary)' }}>
                No tool or resource responses recorded yet.
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {heaviestResponses.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => onInspectExchange(ex.id)}
                    className="w-full py-2 flex items-center justify-between gap-2 text-left text-xs cursor-pointer hover:opacity-80"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0">
                      <div className="font-mono-code font-medium truncate">
                        {ex.toolName ?? ex.resourceUri ?? ex.method}
                      </div>
                      <div className="text-[11px] font-mono-code" style={{ color: 'var(--text-muted)' }}>
                        {formatBytes(ex.responseBytes)} · {formatLatency(ex.latencyMs)}
                        {ex.hasBinaryBlob ? ' · base64 blob' : ''}
                      </div>
                    </div>
                    <span
                      className="font-mono-code font-semibold shrink-0"
                      style={{
                        color:
                          ex.responseTokens >= thresholds.responseTokensCritical
                            ? 'var(--danger)'
                            : ex.responseTokens >= thresholds.responseTokensWarning
                              ? 'var(--warn)'
                              : 'var(--text-primary)',
                      }}
                    >
                      {ex.responseTokens.toLocaleString()} tok
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {metrics.topToolsByCalls.length > 0 ? (
            <div>
              <h3 className="text-xs uppercase tracking-wider font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>
                Tool Call Breakdown
              </h3>
              <table className="w-full text-xs font-mono-code border-collapse">
                <thead>
                  <tr className="border-b text-[10px]" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                    <th className="text-left py-1 font-medium">Tool</th>
                    <th className="text-right py-1 font-medium">Calls</th>
                    <th className="text-right py-1 font-medium">Err</th>
                    <th className="text-right py-1 font-medium">Avg ms</th>
                    <th className="text-right py-1 font-medium">Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.topToolsByCalls.map((t) => (
                    <tr key={t.name} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                      <td className="py-1.5 truncate max-w-[160px]">{t.name}</td>
                      <td className="py-1.5 text-right">{t.calls}</td>
                      <td className="py-1.5 text-right" style={{ color: t.errors > 0 ? 'var(--danger)' : 'var(--text-muted)' }}>
                        {t.errors}
                      </td>
                      <td className="py-1.5 text-right">{formatLatency(t.avgLatencyMs)}</td>
                      <td className="py-1.5 text-right font-semibold">{formatTokens(t.totalTokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      </div>

      {/* Alerts Grid */}
      <section
        className="rounded-xl border p-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Flame className="w-4 h-4" style={{ color: alerts.length > 0 ? 'var(--danger)' : 'var(--ok)' }} />
            Context Bloat &amp; Performance Alerts ({alerts.length})
          </h2>
          <span className="font-mono-code text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Tool warn &ge;{thresholds.toolSchemaWarning} tok · Resp warn &ge;{thresholds.responseTokensWarning} tok
          </span>
        </div>

        {alerts.length === 0 ? (
          <div className="text-xs py-4 text-center" style={{ color: 'var(--text-secondary)' }}>
            No context bloat or latency alerts triggered yet. Your MCP footprint looks lean!
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
            {alerts.map((alert) => {
              const isCritical = alert.severity === 'critical';
              return (
                <div
                  key={alert.id}
                  className="rounded-lg border p-3 flex flex-col justify-between gap-2"
                  style={{
                    backgroundColor: isCritical ? 'var(--danger-soft)' : 'var(--warn-soft)',
                    borderColor: isCritical ? 'var(--danger)' : 'var(--warn)',
                  }}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {isCritical ? (
                          <Flame className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--danger)' }} />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--warn)' }} />
                        )}
                        <span className="text-xs font-semibold">{alert.title}</span>
                      </div>
                      <span
                        className="font-mono-code text-[10px] uppercase font-bold px-1.5 py-0.2 rounded shrink-0"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          color: isCritical ? 'var(--danger)' : 'var(--warn)',
                        }}
                      >
                        {alert.severity}
                      </span>
                    </div>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-primary)' }}>
                      {alert.detail}
                    </p>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                      Tip: {alert.hint}
                    </p>
                  </div>
                  {alert.exchangeId ? (
                    <div>
                      <button
                        type="button"
                        onClick={() => onInspectExchange(alert.exchangeId!)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium underline cursor-pointer"
                        style={{ color: 'var(--accent)' }}
                      >
                        Inspect call <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
