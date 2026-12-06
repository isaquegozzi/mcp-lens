import type { ReplayRequestPayload, ReplayResponsePayload, RpcExchange } from '../shared/types.js';

export type ReplayExecutor = (payload: ReplayRequestPayload) => Promise<RpcExchange>;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

export function validateReplayTargetPath(targetPath: unknown): string | undefined {
  if (targetPath === undefined) {
    return undefined;
  }
  if (typeof targetPath !== 'string' || targetPath.length === 0) {
    throw new Error('Invalid targetPath: must be a non-empty relative path starting with "/".');
  }
  if (hasControlChar(targetPath)) {
    throw new Error('Invalid targetPath: control characters are not allowed.');
  }
  if (targetPath.includes('\\')) {
    throw new Error('Invalid targetPath: backslashes are not allowed.');
  }
  if (!targetPath.startsWith('/') || targetPath.startsWith('//')) {
    throw new Error('Invalid targetPath: must start with a single "/".');
  }
  return targetPath;
}

export function resolveReplayTargetUrl(target: URL, targetPath: unknown): URL {
  if (target.origin === 'null' || (target.protocol !== 'http:' && target.protocol !== 'https:')) {
    throw new Error('Invalid upstream target: expected http or https origin.');
  }
  const validatedPath = validateReplayTargetPath(targetPath);
  if (validatedPath === undefined) {
    return new URL(target.toString());
  }

  let resolved: URL;
  try {
    resolved = new URL(validatedPath, target.origin);
  } catch {
    throw new Error('Invalid targetPath: malformed relative URL path.');
  }

  if (
    resolved.origin !== target.origin ||
    resolved.protocol !== target.protocol ||
    resolved.host !== target.host ||
    resolved.username !== '' ||
    resolved.password !== ''
  ) {
    throw new Error('Invalid targetPath: resolved origin must match the upstream target origin.');
  }

  return resolved;
}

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
      validateReplayTargetPath(payload.targetPath);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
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
