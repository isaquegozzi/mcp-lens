import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { ReplayController } from '../core/replay.js';
import type { TraceStore } from '../core/store.js';
import { registerApiRoutes } from './routes.js';
import { registerWsRoutes } from './ws.js';

export interface DashboardServerOptions {
  store: TraceStore;
  replayController: ReplayController;
  host?: string;
  port?: number;
  strictPort?: boolean;
  webDistDir?: string;
}

function resolveDefaultWebDistDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, 'web'),
    resolve(here, '../web'),
    resolve(here, '../../dist/web'),
    resolve(process.cwd(), 'dist/web'),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

export class DashboardServer {
  private app: FastifyInstance | null = null;
  private cleanupWs: (() => void) | null = null;
  private boundPort = 0;

  constructor(private readonly options: DashboardServerOptions) {}

  get port(): number {
    return this.boundPort;
  }

  get url(): string {
    const host = this.options.host ?? '127.0.0.1';
    return `http://${host}:${this.boundPort}`;
  }

  async start(): Promise<{ url: string; port: number }> {
    const host = this.options.host ?? '127.0.0.1';
    const startPort = this.options.port ?? 4820;
    const maxAttempts = this.options.strictPort ? 1 : 25;

    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidatePort = startPort === 0 ? 0 : startPort + attempt;
      const app = await this.createApp();
      try {
        const address = await app.listen({ host, port: candidatePort });
        const parsed = new URL(address);
        this.boundPort = Number(parsed.port);
        this.app = app;
        this.options.store.updateMeta({ uiUrl: this.url });
        return { url: this.url, port: this.boundPort };
      } catch (err: any) {
        lastError = err;
        await app.close().catch(() => undefined);
        if (err?.code !== 'EADDRINUSE' || this.options.strictPort || startPort === 0) {
          throw err;
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Failed to bind dashboard server port');
  }

  private async createApp(): Promise<FastifyInstance> {
    // CRITICAL: Fastify logger MUST stay disabled so stdout is never polluted in stdio mode
    const app = Fastify({ logger: false, bodyLimit: 25 * 1024 * 1024 });

    await app.register(fastifyWebsocket);
    registerApiRoutes(app, this.options.store, this.options.replayController);
    this.cleanupWs = registerWsRoutes(app, this.options.store);

    const webDir = this.options.webDistDir ?? resolveDefaultWebDistDir();
    if (webDir && existsSync(resolve(webDir, 'index.html'))) {
      await app.register(fastifyStatic, {
        root: webDir,
        prefix: '/',
      });

      app.setNotFoundHandler((request, reply) => {
        if (request.url.startsWith('/api/') || request.url.startsWith('/ws')) {
          return reply.status(404).send({ error: 'Not Found' });
        }
        return reply.sendFile('index.html');
      });
    } else {
      app.get('/', async (_request, reply) => {
        return reply
          .type('text/html; charset=utf-8')
          .send(
            '<!doctype html><html><body style="font-family:monospace;padding:24px;background:#09090b;color:#e4e4e7">' +
              '<h2>mcp-lens API is running</h2>' +
              '<p>Frontend bundle not built yet. Run <code>npm run build:web</code> or <code>npm run dev:web</code>.</p>' +
              '</body></html>',
          );
      });
    }

    return app;
  }

  async stop(): Promise<void> {
    if (this.cleanupWs) {
      this.cleanupWs();
      this.cleanupWs = null;
    }
    if (this.app) {
      const instance = this.app;
      this.app = null;
      await instance.close();
    }
  }
}
