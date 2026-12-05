import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BloatThresholds,
  ReplayRequestPayload,
  ReplayResponsePayload,
  RpcExchange,
  SessionSnapshot,
  WsServerEvent,
} from '../../../src/shared/types.js';

export type WsStatus = 'connecting' | 'open' | 'reconnecting';

export function useLiveStream() {
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [paused, setPaused] = useState(false);

  const pausedRef = useRef(false);
  const queuedEventsRef = useRef<WsServerEvent[]>([]);

  const applyEvent = useCallback((prev: SessionSnapshot | null, event: WsServerEvent): SessionSnapshot | null => {
    if (event.type === 'snapshot' || event.type === 'cleared') {
      return event.payload;
    }
    if (!prev) return prev;

    switch (event.type) {
      case 'exchange:upsert': {
        const incoming: RpcExchange = event.payload;
        const idx = prev.exchanges.findIndex((e) => e.id === incoming.id);
        let nextExchanges: RpcExchange[];
        if (idx === -1) {
          nextExchanges = [...prev.exchanges, incoming];
        } else {
          nextExchanges = prev.exchanges.slice();
          nextExchanges[idx] = incoming;
        }
        return { ...prev, exchanges: nextExchanges };
      }
      case 'log:add':
        return { ...prev, logs: [...prev.logs, event.payload] };
      case 'profile:update':
        return {
          ...prev,
          metrics: event.payload.metrics,
          toolSchemas: event.payload.toolSchemas,
          alerts: event.payload.alerts,
        };
      case 'meta:update':
        return { ...prev, meta: event.payload };
      case 'thresholds:update':
        return { ...prev, thresholds: event.payload };
      default:
        return prev;
    }
  }, []);

  const togglePause = useCallback(() => {
    setPaused((prev) => {
      const next = !prev;
      pausedRef.current = next;
      if (!next && queuedEventsRef.current.length > 0) {
        const pending = queuedEventsRef.current;
        queuedEventsRef.current = [];
        setSnapshot((cur) => pending.reduce((acc, ev) => applyEvent(acc, ev), cur));
      }
      return next;
    });
  }, [applyEvent]);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    // Fetch initial snapshot over HTTP immediately for fast first paint
    fetch('/api/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SessionSnapshot | null) => {
        if (active && data) setSnapshot(data);
      })
      .catch(() => undefined);

    const connect = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (!active) return;
        setWsStatus('open');
      };

      ws.onmessage = (msg) => {
        if (!active) return;
        try {
          const event = JSON.parse(String(msg.data)) as WsServerEvent;
          if (pausedRef.current && event.type !== 'snapshot' && event.type !== 'cleared') {
            queuedEventsRef.current.push(event);
            return;
          }
          setSnapshot((prev) => applyEvent(prev, event));
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsStatus('reconnecting');
        retryTimer = setTimeout(connect, 1200);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  }, [applyEvent]);

  const clearSession = useCallback(async () => {
    const res = await fetch('/api/clear', { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as { snapshot: SessionSnapshot };
      queuedEventsRef.current = [];
      setSnapshot(data.snapshot);
    }
  }, []);

  const replayRequest = useCallback(async (payload: ReplayRequestPayload): Promise<ReplayResponsePayload> => {
    const res = await fetch('/api/replay', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return (await res.json()) as ReplayResponsePayload;
  }, []);

  const importTraceFile = useCallback(async (file: File): Promise<{ ok: boolean; error?: string }> => {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(json),
      });
      const data = (await res.json()) as { ok: boolean; snapshot?: SessionSnapshot; error?: string };
      if (data.ok && data.snapshot) {
        setSnapshot(data.snapshot);
      }
      return data;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }, []);

  const updateThresholds = useCallback(async (patch: Partial<BloatThresholds>) => {
    const res = await fetch('/api/thresholds', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const stateRes = await fetch('/api/state');
      if (stateRes.ok) {
        setSnapshot((await stateRes.json()) as SessionSnapshot);
      }
    }
  }, []);

  return {
    snapshot,
    wsStatus,
    paused,
    togglePause,
    clearSession,
    replayRequest,
    importTraceFile,
    updateThresholds,
  };
}
