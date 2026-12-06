import type { FastifyInstance } from 'fastify';
import type { TraceStore } from '../core/store.js';
import { rejectLoopbackRequest, validateLoopbackRequest } from './security.js';

interface WsClientSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: string, listener: (...args: any[]) => void): void;
}

export function registerWsRoutes(
  app: FastifyInstance,
  store: TraceStore,
  getBoundPort?: () => number,
  bindHost?: string,
): () => void {
  const clients = new Set<WsClientSocket>();

  const resolveBoundPort = (): number => {
    if (getBoundPort) {
      const port = getBoundPort();
      if (port > 0) return port;
    }
    const addr = app.server.address();
    if (addr && typeof addr === 'object' && typeof addr.port === 'number' && addr.port > 0) {
      return addr.port;
    }
    return 0;
  };

  const unsubscribe = store.subscribe((event) => {
    if (clients.size === 0) return;
    const serialized = JSON.stringify(event);
    for (const socket of clients) {
      if (socket.readyState === 1) {
        try {
          socket.send(serialized);
        } catch {
          clients.delete(socket);
        }
      }
    }
  });

  app.get(
    '/ws',
    {
      websocket: true,
      onRequest: async (request, reply) => {
        const isWebSocket = Boolean((request as { ws?: boolean }).ws);
        const check = validateLoopbackRequest({
          method: request.method,
          url: request.url,
          rawUrl: request.raw.url,
          headers: request.headers,
          rawHeaders: request.raw.rawHeaders,
          port: resolveBoundPort(),
          bindHost,
          isWebSocket: true,
        });
        if (!check.ok) {
          return rejectLoopbackRequest(request, reply, check.reason, isWebSocket);
        }
      },
    },
    (socket, request) => {
      const check = validateLoopbackRequest({
        method: request.method,
        url: request.url,
        rawUrl: request.raw.url,
        headers: request.headers,
        rawHeaders: request.raw.rawHeaders,
        port: resolveBoundPort(),
        bindHost,
        isWebSocket: true,
      });
      if (!check.ok) {
        try {
          socket.close(1008, 'Forbidden');
        } catch {
          // ignore close errors
        }
        return;
      }

      clients.add(socket);

      try {
        socket.send(
          JSON.stringify({
            type: 'snapshot',
            payload: store.getSnapshot(),
          }),
        );
      } catch {
        clients.delete(socket);
      }

      socket.on('close', () => {
        clients.delete(socket);
      });
      socket.on('error', () => {
        clients.delete(socket);
      });
    },
  );

  return () => {
    unsubscribe();
    for (const socket of clients) {
      try {
        socket.close();
      } catch {
        // ignore close errors
      }
    }
    clients.clear();
  };
}
