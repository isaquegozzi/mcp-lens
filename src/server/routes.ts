import type { FastifyInstance } from 'fastify';
import { validateReplayTargetPath, type ReplayController } from '../core/replay.js';
import type { TraceStore } from '../core/store.js';
import type { BloatThresholds, ReplayRequestPayload } from '../shared/types.js';

export function registerApiRoutes(
  app: FastifyInstance,
  store: TraceStore,
  replayController: ReplayController,
): void {
  app.get('/api/health', async () => {
    const meta = store.getMeta();
    return {
      ok: true,
      mode: meta.mode,
      connected: meta.connected,
      canReplay: replayController.canReplay,
      uiUrl: meta.uiUrl,
      proxyUrl: meta.proxyUrl,
    };
  });

  app.get('/api/state', async () => {
    return store.getSnapshot();
  });

  app.post<{ Body: ReplayRequestPayload }>('/api/replay', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply.status(400).send({ ok: false, error: 'Missing JSON request body.' });
    }
    if (body.targetPath !== undefined) {
      try {
        validateReplayTargetPath(body.targetPath);
      } catch (err) {
        return reply.status(400).send({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    const result = await replayController.replay(body);
    if (!result.ok) {
      return reply.status(replayController.canReplay ? 400 : 503).send(result);
    }
    return reply.status(200).send(result);
  });

  app.get('/api/export', async (_request, reply) => {
    const trace = store.exportTrace();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return reply
      .header('content-type', 'application/json; charset=utf-8')
      .header('content-disposition', `attachment; filename="mcp-lens-trace-${stamp}.json"`)
      .send(trace);
  });

  app.post('/api/import', async (request, reply) => {
    try {
      const snapshot = store.importTrace(request.body);
      return reply.status(200).send({ ok: true, snapshot });
    } catch (err) {
      return reply.status(400).send({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/clear', async () => {
    const snapshot = store.clear();
    return { ok: true, snapshot };
  });

  app.patch<{ Body: Partial<BloatThresholds> }>('/api/thresholds', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object') {
      return reply.status(400).send({ ok: false, error: 'Expected thresholds object.' });
    }
    const sanitized: Partial<BloatThresholds> = {};
    const numericKeys: Array<keyof BloatThresholds> = [
      'toolSchemaWarning',
      'toolSchemaCritical',
      'totalSchemaWarning',
      'totalSchemaCritical',
      'responseTokensWarning',
      'responseTokensCritical',
      'latencyWarningMs',
      'latencyCriticalMs',
      'contextWindowBudget',
    ];
    for (const key of numericKeys) {
      const val = body[key];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        sanitized[key] = val;
      }
    }
    const thresholds = store.updateThresholds(sanitized);
    return reply.status(200).send({ ok: true, thresholds });
  });
}
