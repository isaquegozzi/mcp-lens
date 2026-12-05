import { AlertTriangle, Clock, Cpu, Flame, Layers } from 'lucide-react';
import type { BloatThresholds, SessionMetrics } from '../../../src/shared/types.js';
import { formatLatency, formatTokens } from '../lib/format.js';

interface KpiStripProps {
  metrics: SessionMetrics;
  thresholds: BloatThresholds;
  onJumpToBloat: () => void;
}

export function KpiStrip({ metrics, thresholds, onJumpToBloat }: KpiStripProps) {
  const totalErrors = metrics.errorCount + metrics.toolErrorCount;
  const budgetPct = Math.min(100, metrics.contextBudgetPercent);
  const budgetColor =
    budgetPct >= 25 ? 'var(--danger)' : budgetPct >= 10 ? 'var(--warn)' : 'var(--accent)';

  return (
    <section
      aria-label="Session telemetry summary"
      className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 px-4 py-2.5 border-b shrink-0"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* 1. Exchanges & Errors */}
      <div
        className="rounded-lg border px-3 py-2 flex flex-col justify-between"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <span>RPC Traffic</span>
          <Layers className="w-3.5 h-3.5" aria-hidden="true" />
        </div>
        <div className="flex items-baseline gap-2 mt-1">
          <span className="font-mono-code text-lg font-semibold">{metrics.totalExchanges}</span>
          {totalErrors > 0 ? (
            <span
              className="font-mono-code text-[11px] font-medium px-1.5 py-0.2 rounded"
              style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              {totalErrors} err
            </span>
          ) : (
            <span
              className="font-mono-code text-[11px]"
              style={{ color: 'var(--ok)' }}
            >
              0 err
            </span>
          )}
          {metrics.notificationCount > 0 ? (
            <span className="font-mono-code text-[11px]" style={{ color: 'var(--text-muted)' }}>
              · {metrics.notificationCount} notif
            </span>
          ) : null}
        </div>
      </div>

      {/* 2. Latency */}
      <div
        className="rounded-lg border px-3 py-2 flex flex-col justify-between"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <span>Latency (P50 / P95)</span>
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
        </div>
        <div className="flex items-baseline gap-2 mt-1 font-mono-code">
          <span className="text-lg font-semibold">{formatLatency(metrics.p50LatencyMs)}</span>
          <span
            className="text-xs"
            style={{
              color:
                metrics.p95LatencyMs >= thresholds.latencyWarningMs
                  ? 'var(--warn)'
                  : 'var(--text-secondary)',
            }}
          >
            p95 {formatLatency(metrics.p95LatencyMs)}
          </span>
        </div>
      </div>

      {/* 3. Tool Schema Footprint */}
      <div
        className="rounded-lg border px-3 py-2 flex flex-col justify-between"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <span>Tool Schema Overhead</span>
          <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
        </div>
        <div className="flex items-baseline gap-2 mt-1 font-mono-code">
          <span
            className="text-lg font-semibold"
            style={{
              color:
                metrics.schemaTokens >= thresholds.totalSchemaCritical
                  ? 'var(--danger)'
                  : metrics.schemaTokens >= thresholds.totalSchemaWarning
                    ? 'var(--warn)'
                    : 'var(--text-primary)',
            }}
          >
            {formatTokens(metrics.schemaTokens)} tok
          </span>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {metrics.toolCount} {metrics.toolCount === 1 ? 'tool' : 'tools'}
          </span>
        </div>
      </div>

      {/* 4. Cumulative Context */}
      <div
        className="rounded-lg border px-3 py-2 flex flex-col justify-between"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <span>Context Consumed</span>
          <span className="font-mono-code">{metrics.contextBudgetPercent.toFixed(1)}%</span>
        </div>
        <div className="mt-1">
          <div className="flex items-baseline justify-between font-mono-code">
            <span className="text-lg font-semibold">{formatTokens(metrics.cumulativeContextTokens)}</span>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              / {formatTokens(thresholds.contextWindowBudget)}
            </span>
          </div>
          <div
            className="h-1.5 rounded-full overflow-hidden mt-1"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${Math.max(budgetPct, metrics.cumulativeContextTokens > 0 ? 2 : 0)}%`, backgroundColor: budgetColor }}
            />
          </div>
        </div>
      </div>

      {/* 5. Context Bloat Alerts */}
      <button
        type="button"
        onClick={onJumpToBloat}
        className="rounded-lg border px-3 py-2 flex flex-col justify-between text-left transition-colors cursor-pointer col-span-2 lg:col-span-1"
        style={{
          backgroundColor: metrics.criticalAlertCount > 0 ? 'var(--danger-soft)' : 'var(--bg-surface)',
          borderColor:
            metrics.criticalAlertCount > 0
              ? 'var(--danger)'
              : metrics.alertCount > 0
                ? 'var(--warn)'
                : 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
          <span>Bloat Alerts</span>
          {metrics.criticalAlertCount > 0 ? (
            <Flame className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} aria-hidden="true" />
          ) : (
            <AlertTriangle
              className="w-3.5 h-3.5"
              style={{ color: metrics.alertCount > 0 ? 'var(--warn)' : 'var(--ok)' }}
              aria-hidden="true"
            />
          )}
        </div>
        <div className="flex items-baseline gap-2 mt-1 font-mono-code">
          <span
            className="text-lg font-semibold"
            style={{
              color:
                metrics.criticalAlertCount > 0
                  ? 'var(--danger)'
                  : metrics.alertCount > 0
                    ? 'var(--warn)'
                    : 'var(--ok)',
            }}
          >
            {metrics.alertCount}
          </span>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {metrics.criticalAlertCount > 0
              ? `${metrics.criticalAlertCount} critical`
              : metrics.alertCount > 0
                ? 'warnings'
                : 'healthy'}
          </span>
        </div>
      </button>
    </section>
  );
}
