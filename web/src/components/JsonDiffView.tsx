import { useMemo, useState } from 'react';
import type { RpcExchange } from '../../../src/shared/types.js';
import { formatLatency, formatTime, formatTokens } from '../lib/format.js';
import { computeJsonDiff } from '../lib/json-diff.js';

interface JsonDiffViewProps {
  current: RpcExchange;
  allExchanges: RpcExchange[];
  initialCompareId?: string;
}

export function JsonDiffView({ current, allExchanges, initialCompareId }: JsonDiffViewProps) {
  const candidates = useMemo(
    () => allExchanges.filter((e) => e.id !== current.id),
    [allExchanges, current.id],
  );

  const defaultTarget = useMemo(() => {
    if (initialCompareId && candidates.some((c) => c.id === initialCompareId)) {
      return initialCompareId;
    }
    if (current.replayedFromId && candidates.some((c) => c.id === current.replayedFromId)) {
      return current.replayedFromId;
    }
    const sameTool = candidates
      .slice()
      .reverse()
      .find((c) => c.method === current.method && c.toolName === current.toolName);
    return sameTool?.id ?? candidates[candidates.length - 1]?.id ?? '';
  }, [candidates, current.method, current.replayedFromId, current.toolName, initialCompareId]);

  const [compareId, setCompareId] = useState<string>(defaultTarget);
  const [section, setSection] = useState<'response' | 'request'>('response');
  const [changesOnly, setChangesOnly] = useState(false);

  const baseline = candidates.find((c) => c.id === compareId) ?? null;

  const diff = useMemo(() => {
    if (!baseline) return null;
    const left = section === 'response' ? baseline.response : baseline.request;
    const right = section === 'response' ? current.response : current.request;
    return computeJsonDiff(left, right);
  }, [baseline, current.request, current.response, section]);

  if (candidates.length === 0) {
    return (
      <div className="p-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
        Need at least two captured exchanges to compare JSON payloads. Try replaying this call first.
      </div>
    );
  }

  const latencyDelta =
    baseline?.latencyMs !== undefined && current.latencyMs !== undefined
      ? current.latencyMs - baseline.latencyMs
      : null;
  const tokenDelta = baseline ? current.totalTokens - baseline.totalTokens : null;

  const displayedLines = diff
    ? changesOnly
      ? diff.lines.filter((l) => l.type !== 'context')
      : diff.lines
    : [];

  return (
    <div className="flex flex-col h-full">
      <div
        className="flex flex-wrap items-center gap-2 p-3 border-b text-xs"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <label className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="shrink-0" style={{ color: 'var(--text-secondary)' }}>
            Baseline:
          </span>
          <select
            value={compareId}
            onChange={(e) => setCompareId(e.target.value)}
            className="flex-1 min-w-0 px-2 py-1 rounded border font-mono-code text-[11px]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                [{formatTime(c.startedAt)}] {c.toolName ? `${c.method} · ${c.toolName}` : c.method} ({formatLatency(c.latencyMs)}, {formatTokens(c.totalTokens)} tok)
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSection('response')}
            className="px-2 py-1 rounded text-[11px] font-medium cursor-pointer border"
            style={{
              backgroundColor: section === 'response' ? 'var(--accent-soft)' : 'var(--bg-surface)',
              borderColor: section === 'response' ? 'var(--accent)' : 'var(--border-subtle)',
              color: section === 'response' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            Response
          </button>
          <button
            type="button"
            onClick={() => setSection('request')}
            className="px-2 py-1 rounded text-[11px] font-medium cursor-pointer border"
            style={{
              backgroundColor: section === 'request' ? 'var(--accent-soft)' : 'var(--bg-surface)',
              borderColor: section === 'request' ? 'var(--accent)' : 'var(--border-subtle)',
              color: section === 'request' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            Request
          </button>
          <label className="flex items-center gap-1 ml-1 text-[11px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={changesOnly}
              onChange={(e) => setChangesOnly(e.target.checked)}
            />
            Changes only
          </label>
        </div>
      </div>

      {/* Delta Summary */}
      {baseline && diff ? (
        <div
          className="flex flex-wrap items-center gap-3 px-3 py-2 border-b font-mono-code text-[11px]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <span style={{ color: 'var(--ok)' }}>+{diff.addedCount} added</span>
          <span style={{ color: 'var(--danger)' }}>-{diff.removedCount} removed</span>
          {latencyDelta !== null ? (
            <span style={{ color: latencyDelta <= 0 ? 'var(--ok)' : 'var(--warn)' }}>
              Δ latency: {latencyDelta >= 0 ? '+' : ''}
              {Math.round(latencyDelta)} ms
            </span>
          ) : null}
          {tokenDelta !== null ? (
            <span style={{ color: tokenDelta <= 0 ? 'var(--ok)' : 'var(--warn)' }}>
              Δ tokens: {tokenDelta >= 0 ? '+' : ''}
              {tokenDelta.toLocaleString()}
            </span>
          ) : null}
          {diff.truncated ? (
            <span style={{ color: 'var(--text-muted)' }}>(diff capped at 600 lines)</span>
          ) : null}
        </div>
      ) : null}

      <div className="flex-1 overflow-auto p-2 font-mono-code text-[11px] leading-5">
        {displayedLines.length === 0 ? (
          <div className="p-4 text-center" style={{ color: 'var(--text-muted)' }}>
            Payloads are identical.
          </div>
        ) : (
          displayedLines.map((line, i) => {
            const bg =
              line.type === 'added'
                ? 'var(--ok-soft)'
                : line.type === 'removed'
                  ? 'var(--danger-soft)'
                  : 'transparent';
            const sign = line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' ';
            const color =
              line.type === 'added'
                ? 'var(--ok)'
                : line.type === 'removed'
                  ? 'var(--danger)'
                  : 'var(--text-secondary)';
            return (
              <div key={i} className="flex whitespace-pre-wrap break-all px-1.5 rounded-sm" style={{ backgroundColor: bg }}>
                <span className="w-8 shrink-0 text-right pr-2 select-none opacity-60">
                  {line.lineA ?? ''}
                </span>
                <span className="w-8 shrink-0 text-right pr-2 select-none opacity-60">
                  {line.lineB ?? ''}
                </span>
                <span className="w-4 shrink-0 select-none font-bold" style={{ color }}>
                  {sign}
                </span>
                <span style={{ color: line.type === 'context' ? 'var(--text-primary)' : color }}>
                  {line.text}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
