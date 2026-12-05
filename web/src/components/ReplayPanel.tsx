import { useEffect, useState } from 'react';
import { ArrowRightLeft, Play, RotateCcw } from 'lucide-react';
import type { ReplayRequestPayload, ReplayResponsePayload, RpcExchange } from '../../../src/shared/types.js';
import { formatLatency, formatTokens, safeJsonStringify } from '../lib/format.js';

interface ReplayPanelProps {
  exchange: RpcExchange;
  canReplay: boolean;
  onReplay: (payload: ReplayRequestPayload) => Promise<ReplayResponsePayload>;
  onSelectExchange: (id: string, openDiffAgainstId?: string) => void;
}

function extractInitialParams(exchange: RpcExchange): string {
  if (exchange.request && typeof exchange.request === 'object' && 'params' in exchange.request) {
    const params = (exchange.request as { params?: unknown }).params;
    return params !== undefined ? safeJsonStringify(params, 2) : '{}';
  }
  return '{}';
}

export function ReplayPanel({ exchange, canReplay, onReplay, onSelectExchange }: ReplayPanelProps) {
  const [method, setMethod] = useState(exchange.method);
  const [paramsText, setParamsText] = useState(() => extractInitialParams(exchange));
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<RpcExchange | null>(null);

  useEffect(() => {
    setMethod(exchange.method);
    setParamsText(extractInitialParams(exchange));
    setError(null);
    setLastResult(null);
  }, [exchange]);

  const handleRun = async () => {
    setError(null);
    let parsedParams: unknown = undefined;
    const trimmed = paramsText.trim();
    if (trimmed.length > 0) {
      try {
        parsedParams = JSON.parse(trimmed);
      } catch (err) {
        setError(`Invalid JSON in params: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    setRunning(true);
    try {
      const res = await onReplay({
        exchangeId: exchange.id,
        method: method.trim(),
        params: parsedParams,
        targetPath: exchange.httpMeta?.path,
      });
      if (!res.ok) {
        setError(res.error ?? 'Replay failed.');
      } else if (res.exchange) {
        setLastResult(res.exchange);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="p-3.5 flex flex-col gap-3 h-full overflow-auto">
      {!canReplay ? (
        <div
          className="rounded-lg border p-3 text-xs"
          style={{
            backgroundColor: 'var(--warn-soft)',
            borderColor: 'var(--warn)',
            color: 'var(--text-primary)',
          }}
        >
          Replay requires a live proxy connection (<code className="font-mono-code">stdio</code>,{' '}
          <code className="font-mono-code">proxy</code>, or <code className="font-mono-code">demo</code>).
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <label className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
          JSON-RPC Method
        </label>
        <input
          type="text"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          disabled={!canReplay || running}
          className="px-2.5 py-1.5 rounded border font-mono-code text-xs"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      <div className="flex flex-col gap-1 flex-1 min-h-[180px]">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Params (editable JSON)
          </label>
          <button
            type="button"
            onClick={() => setParamsText(extractInitialParams(exchange))}
            className="inline-flex items-center gap-1 text-[11px] cursor-pointer hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>
        <textarea
          value={paramsText}
          onChange={(e) => setParamsText(e.target.value)}
          disabled={!canReplay || running}
          spellCheck={false}
          className="flex-1 min-h-[160px] p-2.5 rounded border font-mono-code text-xs resize-y"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      {error ? (
        <div
          className="rounded border px-3 py-2 text-xs font-mono-code"
          style={{
            backgroundColor: 'var(--danger-soft)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          {error}
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleRun}
          disabled={!canReplay || running || !method.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold cursor-pointer disabled:opacity-50"
          style={{
            backgroundColor: 'var(--accent)',
            color: '#06121c',
          }}
        >
          <Play className="w-3.5 h-3.5" />
          {running ? 'Sending Replay…' : 'Send Replay'}
        </button>

        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Injected with an isolated replay ID — never leaks to your IDE client.
        </span>
      </div>

      {lastResult ? (
        <div
          className="rounded-lg border p-3 flex flex-col gap-2"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: lastResult.status === 'ok' ? 'var(--ok)' : 'var(--danger)',
          }}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold" style={{ color: lastResult.status === 'ok' ? 'var(--ok)' : 'var(--danger)' }}>
              Replay completed ({lastResult.status})
            </span>
            <button
              type="button"
              onClick={() => onSelectExchange(lastResult.id, exchange.id)}
              className="inline-flex items-center gap-1 text-[11px] font-medium underline cursor-pointer"
              style={{ color: 'var(--accent)' }}
            >
              <ArrowRightLeft className="w-3 h-3" />
              Diff vs Original
            </button>
          </div>
          <div className="flex flex-wrap gap-4 font-mono-code text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <span>
              Latency: <strong style={{ color: 'var(--text-primary)' }}>{formatLatency(lastResult.latencyMs)}</strong>{' '}
              (was {formatLatency(exchange.latencyMs)})
            </span>
            <span>
              Tokens: <strong style={{ color: 'var(--text-primary)' }}>{formatTokens(lastResult.totalTokens)}</strong>{' '}
              (was {formatTokens(exchange.totalTokens)})
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
