import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Code2,
  Copy,
  Play,
  Search,
  X,
} from 'lucide-react';
import type {
  BloatAlert,
  ReplayRequestPayload,
  ReplayResponsePayload,
  RpcExchange,
} from '../../../src/shared/types.js';
import { formatBytes, formatLatency, formatTime, formatTokens, safeJsonStringify } from '../lib/format.js';
import { JsonDiffView } from './JsonDiffView.js';
import { JsonTreeView } from './JsonTreeView.js';
import { ReplayPanel } from './ReplayPanel.js';

export type InspectorSubTab = 'payload' | 'meta' | 'diff' | 'replay';

interface InspectorDrawerProps {
  exchange: RpcExchange;
  allExchanges: RpcExchange[];
  alerts: BloatAlert[];
  canReplay: boolean;
  activeSubTab: InspectorSubTab;
  onSubTabChange: (tab: InspectorSubTab) => void;
  compareBaselineId?: string;
  onClose: () => void;
  onReplay: (payload: ReplayRequestPayload) => Promise<ReplayResponsePayload>;
  onSelectExchange: (id: string, openDiffAgainstId?: string) => void;
}

export function InspectorDrawer({
  exchange,
  allExchanges,
  alerts,
  canReplay,
  activeSubTab,
  onSubTabChange,
  compareBaselineId,
  onClose,
  onReplay,
  onSelectExchange,
}: InspectorDrawerProps) {
  const [payloadSearch, setPayloadSearch] = useState('');
  const [rawMode, setRawMode] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'req' | 'res' | null>(null);

  const attachedAlerts = alerts.filter((a) => exchange.bloatAlertIds.includes(a.id));

  const handleCopy = async (kind: 'req' | 'res') => {
    const data = kind === 'req' ? exchange.request : exchange.response;
    try {
      await navigator.clipboard.writeText(safeJsonStringify(data, 2));
      setCopiedTarget(kind);
      setTimeout(() => setCopiedTarget(null), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <aside
      aria-label="Exchange inspector"
      className="flex flex-col h-full min-h-0 border-l"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Top Header */}
      <div
        className="flex items-start justify-between gap-2 px-3.5 py-2.5 border-b shrink-0"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono-code text-sm font-semibold truncate">{exchange.method}</span>
            {exchange.toolName ? (
              <span
                className="font-mono-code text-xs px-1.5 py-0.2 rounded"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                {exchange.toolName}
              </span>
            ) : null}
            {exchange.rpcId !== undefined ? (
              <span className="font-mono-code text-[11px]" style={{ color: 'var(--text-muted)' }}>
                id={String(exchange.rpcId)}
              </span>
            ) : null}
          </div>
          <div
            className="flex flex-wrap items-center gap-3 mt-1 font-mono-code text-[11px]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span>{formatTime(exchange.startedAt)}</span>
            <span>{formatLatency(exchange.latencyMs)}</span>
            <span>
              {formatTokens(exchange.totalTokens)} tok ({formatTokens(exchange.requestTokens)}↑ /{' '}
              {formatTokens(exchange.responseTokens)}↓)
            </span>
            <span>{formatBytes(exchange.requestBytes + exchange.responseBytes)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="p-1 rounded cursor-pointer hover:opacity-80"
          style={{ color: 'var(--text-muted)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Sub-tabs */}
      <div
        className="flex items-center justify-between gap-2 px-3 border-b shrink-0"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div role="tablist" aria-label="Inspector views" className="flex items-center gap-1">
          {(
            [
              { id: 'payload', label: 'Payload' },
              { id: 'meta', label: `Meta${attachedAlerts.length > 0 ? ` (${attachedAlerts.length})` : ''}` },
              { id: 'diff', label: 'Diff' },
              { id: 'replay', label: 'Replay' },
            ] as const
          ).map((t) => {
            const selected = activeSubTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSubTabChange(t.id)}
                className="flex items-center gap-1 px-2.5 py-2 text-xs font-medium cursor-pointer"
                style={{ color: selected ? 'var(--text-primary)' : 'var(--text-secondary)' }}
              >
                {t.id === 'diff' ? <ArrowRightLeft className="w-3 h-3" /> : null}
                {t.id === 'replay' ? <Play className="w-3 h-3" /> : null}
                {t.label}
              </button>
            );
          })}
        </div>

        {activeSubTab === 'payload' ? (
          <div className="flex items-center gap-1.5 py-1">
            <div
              className="flex items-center gap-1 px-2 py-0.5 rounded border"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <Search className="w-3 h-3" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={payloadSearch}
                onChange={(e) => setPayloadSearch(e.target.value)}
                placeholder="Find in JSON…"
                className="bg-transparent border-0 outline-none text-[11px] w-28"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
            <button
              type="button"
              onClick={() => setRawMode((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] cursor-pointer"
              style={{
                backgroundColor: rawMode ? 'var(--accent-soft)' : 'var(--bg-surface)',
                borderColor: rawMode ? 'var(--accent)' : 'var(--border-subtle)',
                color: rawMode ? 'var(--accent)' : 'var(--text-secondary)',
              }}
              title="Toggle raw formatted JSON"
            >
              <Code2 className="w-3 h-3" />
              Raw
            </button>
          </div>
        ) : null}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeSubTab === 'payload' ? (
          <div className="h-full overflow-auto p-3.5 flex flex-col gap-4">
            {/* Attached bloat warning banner if any */}
            {attachedAlerts.length > 0 ? (
              <div
                className="rounded-lg border px-3 py-2 text-xs flex flex-col gap-1"
                style={{
                  backgroundColor: 'var(--warn-soft)',
                  borderColor: 'var(--warn)',
                }}
              >
                {attachedAlerts.map((a) => (
                  <div key={a.id} className="flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" style={{ color: 'var(--warn)' }} />
                    <div>
                      <div className="font-semibold">{a.title}</div>
                      <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        {a.hint}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Request Section */}
            <section>
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Request · {formatTokens(exchange.requestTokens)} tokens · {formatBytes(exchange.requestBytes)}
                </h3>
                <button
                  type="button"
                  onClick={() => void handleCopy('req')}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {copiedTarget === 'req' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedTarget === 'req' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div
                className="rounded-lg border p-2.5 overflow-x-auto"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              >
                {rawMode ? (
                  <pre className="m-0 font-mono-code text-xs whitespace-pre-wrap break-all">
                    {safeJsonStringify(exchange.request, 2)}
                  </pre>
                ) : (
                  <JsonTreeView data={exchange.request} searchQuery={payloadSearch} defaultExpandDepth={3} />
                )}
              </div>
            </section>

            {/* Response Section */}
            {exchange.response !== undefined ? (
              <section>
                <div className="flex items-center justify-between mb-1.5">
                  <h3 className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    Response · {formatTokens(exchange.responseTokens)} tokens · {formatBytes(exchange.responseBytes)}
                  </h3>
                  <button
                    type="button"
                    onClick={() => void handleCopy('res')}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {copiedTarget === 'res' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedTarget === 'res' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div
                  className="rounded-lg border p-2.5 overflow-x-auto"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                >
                  {rawMode ? (
                    <pre className="m-0 font-mono-code text-xs whitespace-pre-wrap break-all">
                      {safeJsonStringify(exchange.response, 2)}
                    </pre>
                  ) : (
                    <JsonTreeView data={exchange.response} searchQuery={payloadSearch} defaultExpandDepth={3} />
                  )}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}

        {activeSubTab === 'meta' ? (
          <div className="h-full overflow-auto p-3.5 flex flex-col gap-4 text-xs">
            <div
              className="rounded-lg border p-3 grid grid-cols-2 gap-y-2 gap-x-4 font-mono-code text-[11px]"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            >
              <span style={{ color: 'var(--text-muted)' }}>Exchange ID</span>
              <span className="truncate">{exchange.id}</span>
              <span style={{ color: 'var(--text-muted)' }}>Direction</span>
              <span>{exchange.direction}</span>
              <span style={{ color: 'var(--text-muted)' }}>Category</span>
              <span>{exchange.category}</span>
              <span style={{ color: 'var(--text-muted)' }}>Origin</span>
              <span>{exchange.origin}</span>
              <span style={{ color: 'var(--text-muted)' }}>Binary Blob</span>
              <span>{exchange.hasBinaryBlob ? 'Yes (base64 detected)' : 'No'}</span>
              {exchange.httpMeta?.statusCode ? (
                <>
                  <span style={{ color: 'var(--text-muted)' }}>HTTP Status</span>
                  <span>
                    {exchange.httpMeta.method} {exchange.httpMeta.path} → {exchange.httpMeta.statusCode}
                  </span>
                </>
              ) : null}
              {exchange.httpMeta?.sessionId ? (
                <>
                  <span style={{ color: 'var(--text-muted)' }}>Mcp-Session-Id</span>
                  <span className="truncate">{exchange.httpMeta.sessionId}</span>
                </>
              ) : null}
              {exchange.httpMeta?.protocolVersion ? (
                <>
                  <span style={{ color: 'var(--text-muted)' }}>MCP-Protocol-Version</span>
                  <span>{exchange.httpMeta.protocolVersion}</span>
                </>
              ) : null}
            </div>

            {exchange.httpMeta?.requestHeaders ? (
              <section>
                <h4 className="text-[11px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Request Headers (secrets redacted)
                </h4>
                <div
                  className="rounded-lg border p-2.5 font-mono-code text-[11px] space-y-1"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                >
                  {Object.entries(exchange.httpMeta.requestHeaders).map(([k, v]) => (
                    <div key={k} className="break-all">
                      <span style={{ color: 'var(--json-key)' }}>{k}</span>:{' '}
                      <span style={{ color: 'var(--text-primary)' }}>{v}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {exchange.httpMeta?.responseHeaders ? (
              <section>
                <h4 className="text-[11px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Response Headers
                </h4>
                <div
                  className="rounded-lg border p-2.5 font-mono-code text-[11px] space-y-1"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                >
                  {Object.entries(exchange.httpMeta.responseHeaders).map(([k, v]) => (
                    <div key={k} className="break-all">
                      <span style={{ color: 'var(--json-key)' }}>{k}</span>:{' '}
                      <span style={{ color: 'var(--text-primary)' }}>{v}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}

        {activeSubTab === 'diff' ? (
          <JsonDiffView
            current={exchange}
            allExchanges={allExchanges}
            initialCompareId={compareBaselineId}
          />
        ) : null}

        {activeSubTab === 'replay' ? (
          <ReplayPanel
            exchange={exchange}
            canReplay={canReplay}
            onReplay={onReplay}
            onSelectExchange={onSelectExchange}
          />
        ) : null}
      </div>
    </aside>
  );
}
