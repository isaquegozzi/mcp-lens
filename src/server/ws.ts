import type { FastifyInstance } from 'fastify';
import type { TraceStore } from '../core/store.js';

interface WsClientSocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  on(event: string, listener: (...args: any[]) => void): void;
}

export function registerWsRoutes(app: FastifyInstance, store: TraceStore): () => void {
  const clients = new Set<WsClientSocket>();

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

  app.get('/ws', { websocket: true }, (socket) => {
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
  });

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
