import type { ReplayRequestPayload, ReplayResponsePayload, RpcExchange } from '../shared/types.js';

export type ReplayExecutor = (payload: ReplayRequestPayload) => Promise<RpcExchange>;

export class ReplayController {
  private executor: ReplayExecutor | null = null;

  register(executor: ReplayExecutor): void {
    this.executor = executor;
  }

  unregister(): void {
    this.executor = null;
  }

  get canReplay(): boolean {
    return this.executor !== null;
  }

  async replay(payload: ReplayRequestPayload): Promise<ReplayResponsePayload> {
    if (!this.executor) {
      return {
        ok: false,
        error: 'Replay is unavailable in this mode (no live MCP server connection).',
      };
    }
    if (!payload.method || typeof payload.method !== 'string') {
      return {
        ok: false,
        error: 'Replay requires a valid JSON-RPC "method" string.',
      };
    }

    try {
      const exchange = await this.executor(payload);
      return { ok: true, exchange };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
