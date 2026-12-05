import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { LogEntry } from '../../../src/shared/types.js';
import { formatTime } from '../lib/format.js';

interface LogsPanelProps {
  logs: LogEntry[];
}

export function LogsPanel({ logs }: LogsPanelProps) {
  const [sourceFilter, setSourceFilter] = useState<'all' | LogEntry['source'] | 'error'>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (sourceFilter === 'error' && entry.level !== 'error') return false;
      if (sourceFilter !== 'all' && sourceFilter !== 'error' && entry.source !== sourceFilter) {
        return false;
      }
      if (!q) return true;
      return entry.message.toLowerCase().includes(q) || entry.source.toLowerCase().includes(q);
    });
  }, [logs, query, sourceFilter]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div
        className="flex flex-wrap items-center gap-2 px-4 py-2 border-b shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="flex items-center gap-1.5 px-2.5 py-1 rounded border flex-1 min-w-[200px]"
          style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
        >
          <Search className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search stderr & transport logs…"
            className="bg-transparent border-0 outline-none text-xs w-full"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>
        {(['all', 'stderr', 'transport', 'proxy', 'error'] as const).map((f) => {
          const active = sourceFilter === f;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setSourceFilter(f)}
              className="px-2 py-1 rounded border text-[11px] font-medium capitalize cursor-pointer"
              style={{
                backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                color: active ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {f}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-auto p-3 font-mono-code text-xs space-y-1">
        {filtered.length === 0 ? (
          <div className="py-12 text-center" style={{ color: 'var(--text-muted)' }}>
            No server stderr or transport log entries yet.
          </div>
        ) : (
          filtered.map((entry) => {
            const levelColor =
              entry.level === 'error'
                ? 'var(--danger)'
                : entry.level === 'warn'
                  ? 'var(--warn)'
                  : 'var(--text-secondary)';
            return (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 px-2.5 py-1.5 rounded border"
                style={{
                  backgroundColor: entry.level === 'error' ? 'var(--danger-soft)' : 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                  {formatTime(entry.timestamp)}
                </span>
                <span
                  className="text-[10px] uppercase font-semibold px-1.5 rounded shrink-0"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: levelColor }}
                >
                  {entry.source}
                </span>
                <span className="whitespace-pre-wrap break-all" style={{ color: 'var(--text-primary)' }}>
                  {entry.message}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
