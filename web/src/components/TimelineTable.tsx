import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Flame,
  Radio,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import type { BloatThresholds, RpcExchange } from '../../../src/shared/types.js';
import { formatLatency, formatTime, formatTokens } from '../lib/format.js';

export type TimelineFilter =
  | 'all'
  | 'tools'
  | 'resources'
  | 'prompts'
  | 'lifecycle'
  | 'errors'
  | 'bloat'
  | 'replay';

interface TimelineTableProps {
  exchanges: RpcExchange[];
  thresholds: BloatThresholds;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

const FILTERS: Array<{ id: TimelineFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'tools', label: 'Tools' },
  { id: 'resources', label: 'Resources' },
  { id: 'prompts', label: 'Prompts' },
  { id: 'lifecycle', label: 'Lifecycle' },
  { id: 'errors', label: 'Errors' },
  { id: 'bloat', label: 'Bloat' },
  { id: 'replay', label: 'Replays' },
];

function statusBadgeStyle(status: RpcExchange['status']): { bg: string; color: string; label: string } {
  switch (status) {
    case 'ok':
      return { bg: 'var(--ok-soft)', color: 'var(--ok)', label: 'OK' };
    case 'error':
      return { bg: 'var(--danger-soft)', color: 'var(--danger)', label: 'RPC ERR' };
    case 'tool_error':
      return { bg: 'var(--danger-soft)', color: 'var(--danger)', label: 'TOOL ERR' };
    case 'notification':
      return { bg: 'var(--purple-soft)', color: 'var(--purple)', label: 'NOTIFY' };
    case 'pending':
      return { bg: 'var(--warn-soft)', color: 'var(--warn)', label: 'PENDING' };
  }
}

export function TimelineTable({ exchanges, thresholds, selectedId, onSelect }: TimelineTableProps) {
  const [filter, setFilter] = useState<TimelineFilter>('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim().toLowerCase());
  const searchInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    return exchanges.filter((ex) => {
      if (filter === 'tools' && ex.category !== 'tools') return false;
      if (filter === 'resources' && ex.category !== 'resources') return false;
      if (filter === 'prompts' && ex.category !== 'prompts') return false;
      if (filter === 'lifecycle' && ex.category !== 'lifecycle') return false;
      if (filter === 'errors' && ex.status !== 'error' && ex.status !== 'tool_error') return false;
      if (filter === 'bloat' && ex.bloatAlertIds.length === 0) return false;
      if (filter === 'replay' && ex.origin !== 'replay') return false;

      if (!deferredSearch) return true;
      if (ex.method.toLowerCase().includes(deferredSearch)) return true;
      if (ex.toolName?.toLowerCase().includes(deferredSearch)) return true;
      if (ex.resourceUri?.toLowerCase().includes(deferredSearch)) return true;
      if (ex.promptName?.toLowerCase().includes(deferredSearch)) return true;
      if (ex.errorMessage?.toLowerCase().includes(deferredSearch)) return true;
      try {
        if (JSON.stringify(ex.request).toLowerCase().includes(deferredSearch)) return true;
        if (ex.response !== undefined && JSON.stringify(ex.response).toLowerCase().includes(deferredSearch)) {
          return true;
        }
      } catch {
        // ignore serialization error
      }
      return false;
    });
  }, [deferredSearch, exchanges, filter]);

  const maxLatency = useMemo(() => {
    let max = 100;
    for (const ex of filtered) {
      if (ex.latencyMs && ex.latencyMs > max) max = ex.latencyMs;
    }
    return max;
  }, [filtered]);

  // Keyboard shortcuts: "/" focuses search, j/k or arrows navigate rows
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if (e.key === '/' && !inInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (inInput || filtered.length === 0) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const idx = filtered.findIndex((item) => item.id === selectedId);
        const next = filtered[Math.min(filtered.length - 1, idx + 1)];
        if (next) onSelect(next.id);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const idx = filtered.findIndex((item) => item.id === selectedId);
        const prev = filtered[Math.max(0, idx === -1 ? 0 : idx - 1)];
        if (prev) onSelect(prev.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filtered, onSelect, selectedId]);

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Filter & Search Toolbar */}
      <div
        className="flex flex-wrap items-center gap-2 px-3 py-2 border-b shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="flex items-center gap-1.5 px-2.5 py-1 rounded border flex-1 min-w-[180px]"
          style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter method, tool, URI, or payload… (/)"
            aria-label="Filter exchanges"
            className="bg-transparent border-0 outline-none text-xs w-full"
            style={{ color: 'var(--text-primary)' }}
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className="px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer border"
                style={{
                  backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto min-h-0">
        {filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center">
            <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              {exchanges.length === 0 ? 'Waiting for MCP JSON-RPC traffic…' : 'No matching exchanges'}
            </p>
            <p className="text-xs mt-1 max-w-md" style={{ color: 'var(--text-secondary)' }}>
              {exchanges.length === 0
                ? 'Connect Claude Code, Cursor, Codex, or Antigravity through this proxy to stream live frames.'
                : 'Try adjusting your search query or category filter.'}
            </p>
          </div>
        ) : (
          <table className="w-full table-fixed border-collapse text-xs">
            <thead
              className="sticky top-0 z-10 text-[11px] uppercase tracking-wider border-b"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              <tr>
                <th scope="col" className="text-left font-medium px-2.5 py-2 w-[78px]">
                  Time
                </th>
                <th scope="col" className="text-left font-medium px-2 py-2">
                  Method / Target
                </th>
                <th scope="col" className="text-left font-medium px-1.5 py-2 w-[76px]">
                  Status
                </th>
                <th scope="col" className="text-right font-medium px-2 py-2 w-[78px]">
                  Latency
                </th>
                <th scope="col" className="text-right font-medium px-2.5 py-2 w-[82px]">
                  Tokens
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((ex, index) => {
                const selected = ex.id === selectedId;
                const badge = statusBadgeStyle(ex.status);
                const hasBloat = ex.bloatAlertIds.length > 0;
                const isHeavyTokens = ex.responseTokens >= thresholds.responseTokensWarning;
                const isSlow = (ex.latencyMs ?? 0) >= thresholds.latencyWarningMs;
                const barWidth = ex.latencyMs ? Math.min(100, Math.max(4, (ex.latencyMs / maxLatency) * 100)) : 0;

                return (
                  <tr
                    key={ex.id}
                    onClick={() => onSelect(ex.id)}
                    className={`border-b cursor-pointer transition-colors ${
                      index >= 24 ? 'timeline-row-deferred' : ''
                    }`}
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: selected ? 'var(--bg-selected)' : 'transparent',
                    }}
                  >
                    <td className="px-2.5 py-2 font-mono-code text-[11px] whitespace-nowrap truncate" style={{ color: 'var(--text-muted)' }}>
                      {formatTime(ex.startedAt).slice(0, 8)}
                    </td>
                    <td className="px-2 py-2 overflow-hidden">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {ex.direction === 'client->server' ? (
                          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
                        ) : (
                          <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--purple)' }} aria-hidden="true" />
                        )}
                        <span className="font-mono-code font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                          {ex.method}
                        </span>
                        {ex.toolName ? (
                          <span
                            className="font-mono-code text-[11px] px-1.5 py-0.2 rounded truncate max-w-[200px]"
                            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--accent)' }}
                          >
                            {ex.toolName}
                          </span>
                        ) : null}
                        {ex.resourceUri ? (
                          <span
                            className="font-mono-code text-[11px] truncate max-w-[200px]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {ex.resourceUri}
                          </span>
                        ) : null}
                        {ex.promptName ? (
                          <span
                            className="font-mono-code text-[11px] px-1.5 rounded"
                            style={{ backgroundColor: 'var(--purple-soft)', color: 'var(--purple)' }}
                          >
                            {ex.promptName}
                          </span>
                        ) : null}
                        {ex.origin === 'replay' ? (
                          <span
                            className="inline-flex items-center gap-0.5 font-mono-code text-[10px] font-semibold px-1.5 rounded shrink-0"
                            style={{ backgroundColor: 'var(--purple-soft)', color: 'var(--purple)' }}
                          >
                            <RotateCw className="w-2.5 h-2.5" />
                            REPLAY
                          </span>
                        ) : null}
                        {ex.httpMeta?.isSse ? (
                          <span
                            className="inline-flex items-center gap-0.5 font-mono-code text-[10px] px-1 rounded shrink-0"
                            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            <Radio className="w-2.5 h-2.5" />
                            SSE
                          </span>
                        ) : null}
                        {hasBloat ? (
                          <Flame
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--danger)' }}
                            aria-label="Context bloat alert"
                          />
                        ) : null}
                      </div>
                      {ex.errorMessage ? (
                        <div className="text-[11px] truncate mt-0.5 pl-5" style={{ color: 'var(--danger)' }}>
                          {ex.errorMessage}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-1.5 py-2 whitespace-nowrap">
                      <span
                        className="font-mono-code text-[10px] font-semibold px-1.5 py-0.5 rounded"
                        style={{ backgroundColor: badge.bg, color: badge.color }}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono-code text-[11px] whitespace-nowrap">
                      <div style={{ color: isSlow ? 'var(--warn)' : 'var(--text-primary)' }}>
                        {formatLatency(ex.latencyMs)}
                      </div>
                      {ex.latencyMs !== undefined ? (
                        <div
                          className="h-1 rounded-full mt-1 ml-auto w-12 overflow-hidden"
                          style={{ backgroundColor: 'var(--bg-elevated)' }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${barWidth}%`,
                              backgroundColor: isSlow ? 'var(--warn)' : 'var(--accent)',
                            }}
                          />
                        </div>
                      ) : null}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono-code text-[11px] whitespace-nowrap">
                      <span
                        className={isHeavyTokens ? 'font-semibold' : ''}
                        style={{
                          color:
                            ex.responseTokens >= thresholds.responseTokensCritical
                              ? 'var(--danger)'
                              : isHeavyTokens
                                ? 'var(--warn)'
                                : 'var(--text-primary)',
                        }}
                      >
                        {formatTokens(ex.totalTokens)}
                      </span>
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {formatTokens(ex.requestTokens)}↑ {formatTokens(ex.responseTokens)}↓
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
