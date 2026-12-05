import { useRef, type ChangeEvent, type KeyboardEvent } from 'react';
import {
  Activity,
  Download,
  Flame,
  Moon,
  Pause,
  Play,
  Sun,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { SessionMeta } from '../../../src/shared/types.js';
import type { WsStatus } from '../hooks/useLiveStream.js';

export type MainTab = 'timeline' | 'bloat' | 'logs';

interface HeaderProps {
  meta: SessionMeta;
  wsStatus: WsStatus;
  activeTab: MainTab;
  onTabChange: (tab: MainTab) => void;
  alertCount: number;
  criticalAlertCount: number;
  logCount: number;
  paused: boolean;
  onTogglePause: () => void;
  onClear: () => void;
  onImport: (file: File) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const MODE_LABELS: Record<SessionMeta['mode'], string> = {
  stdio: 'STDIO',
  http: 'STREAMABLE HTTP',
  demo: 'DEMO · HTTP',
  inspect: 'OFFLINE TRACE',
};

const TABS: Array<{ id: MainTab; label: string }> = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'bloat', label: 'Context Bloat' },
  { id: 'logs', label: 'Logs' },
];

export function Header({
  meta,
  wsStatus,
  activeTab,
  onTabChange,
  alertCount,
  criticalAlertCount,
  logCount,
  paused,
  onTogglePause,
  onClear,
  onImport,
  theme,
  onToggleTheme,
}: HeaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImport(file);
      e.target.value = '';
    }
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = TABS.findIndex((t) => t.id === activeTab);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onTabChange(TABS[(idx + 1) % TABS.length]!.id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onTabChange(TABS[(idx - 1 + TABS.length) % TABS.length]!.id);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onTabChange(TABS[0]!.id);
    } else if (e.key === 'End') {
      e.preventDefault();
      onTabChange(TABS[TABS.length - 1]!.id);
    }
  };

  const isLive = meta.connected && wsStatus === 'open';
  const peerLabel = [meta.clientInfo?.name, meta.serverInfo?.name].filter(Boolean).join(' → ');

  return (
    <header
      className="flex items-center justify-between gap-3 px-4 h-12 shrink-0 border-b"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left: Brand & Connection */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="var(--accent-soft)" />
            <circle cx="14" cy="14" r="6.5" fill="none" stroke="var(--accent)" strokeWidth="2.4" />
            <circle cx="14" cy="14" r="2.2" fill="var(--accent)" />
            <line
              x1="19.2"
              y1="19.2"
              x2="25.5"
              y2="25.5"
              stroke="var(--accent)"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </svg>
          <span className="font-semibold tracking-tight text-sm" style={{ color: 'var(--text-primary)' }}>
            mcp-lens
          </span>
        </div>

        <span
          className="font-mono-code text-[11px] font-medium px-2 py-0.5 rounded border shrink-0"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent)',
          }}
        >
          {MODE_LABELS[meta.mode]}
        </span>

        <div
          className="hidden md:flex items-center gap-1.5 text-xs truncate"
          style={{ color: 'var(--text-secondary)' }}
          title={meta.target}
        >
          <span
            className="inline-block w-2 h-2 rounded-full shrink-0"
            style={{
              backgroundColor: isLive ? 'var(--ok)' : meta.mode === 'inspect' ? 'var(--purple)' : 'var(--warn)',
            }}
          />
          <span className="truncate font-mono-code text-[11px]">
            {peerLabel || meta.target}
          </span>
        </div>
      </div>

      {/* Center: Primary Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Dashboard sections"
        onKeyDown={handleTabKeyDown}
        className="flex items-stretch h-full gap-1 shrink-0"
      >
        {TABS.map((tab) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onTabChange(tab.id)}
              className="flex items-center gap-1.5 px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              style={{
                color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              {tab.id === 'timeline' ? (
                <Activity className="w-3.5 h-3.5" aria-hidden="true" />
              ) : tab.id === 'bloat' ? (
                <Flame
                  className="w-3.5 h-3.5"
                  style={{ color: criticalAlertCount > 0 ? 'var(--danger)' : undefined }}
                  aria-hidden="true"
                />
              ) : (
                <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{tab.label}</span>
              {tab.id === 'bloat' && alertCount > 0 ? (
                <span
                  className="font-mono-code text-[10px] font-semibold px-1.5 py-0.2 rounded-full"
                  style={{
                    backgroundColor: criticalAlertCount > 0 ? 'var(--danger-soft)' : 'var(--warn-soft)',
                    color: criticalAlertCount > 0 ? 'var(--danger)' : 'var(--warn)',
                  }}
                >
                  {alertCount}
                </span>
              ) : null}
              {tab.id === 'logs' && logCount > 0 ? (
                <span
                  className="font-mono-code text-[10px] px-1.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {logCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {meta.mode !== 'inspect' ? (
          <button
            type="button"
            onClick={onTogglePause}
            className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border transition-colors cursor-pointer"
            style={{
              backgroundColor: paused ? 'var(--warn-soft)' : 'var(--bg-elevated)',
              borderColor: paused ? 'var(--warn)' : 'var(--border-subtle)',
              color: paused ? 'var(--warn)' : 'var(--text-primary)',
            }}
            title={paused ? 'Resume live WebSocket updates' : 'Pause live stream'}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{paused ? 'Paused' : 'Live'}</span>
          </button>
        ) : null}

        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Import trace JSON file"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="p-1.5 rounded border transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          title="Import trace JSON"
          aria-label="Import trace JSON"
        >
          <Upload className="w-3.5 h-3.5" />
        </button>

        <a
          href="/api/export"
          download
          className="p-1.5 rounded border transition-colors"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          title="Export trace JSON"
          aria-label="Export trace JSON"
        >
          <Download className="w-3.5 h-3.5" />
        </a>

        <button
          type="button"
          onClick={onClear}
          className="p-1.5 rounded border transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          title="Clear captured session"
          aria-label="Clear captured session"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          className="p-1.5 rounded border transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>
    </header>
  );
}
