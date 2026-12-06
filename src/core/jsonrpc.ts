import { StringDecoder } from 'node:string_decoder';
import type {
  JsonRpcMessage,
  JsonRpcRequest,
  JsonRpcResponse,
  McpCategory,
} from '../shared/types.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isJsonRpcRequest(msg: unknown): msg is JsonRpcRequest {
  if (!isRecord(msg)) return false;
  return typeof msg.method === 'string' && 'id' in msg && msg.id !== undefined;
}

export function isJsonRpcNotification(msg: unknown): msg is JsonRpcRequest {
  if (!isRecord(msg)) return false;
  return typeof msg.method === 'string' && !('id' in msg);
}

export function isJsonRpcResponse(msg: unknown): msg is JsonRpcResponse {
  if (!isRecord(msg)) return false;
  return (
    'id' in msg &&
    typeof msg.method !== 'string' &&
    ('result' in msg || 'error' in msg)
  );
}

export function parseJsonRpcPayload(raw: string): JsonRpcMessage[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const messages: JsonRpcMessage[] = [];
    for (const item of items) {
      if (isJsonRpcRequest(item) || isJsonRpcNotification(item) || isJsonRpcResponse(item)) {
        messages.push(item);
      }
    }
    return messages;
  } catch {
    return [];
  }
}

export function categorizeMethod(method: string): McpCategory {
  if (method.startsWith('tools/') || method === 'notifications/tools/list_changed') {
    return 'tools';
  }
  if (
    method.startsWith('resources/') ||
    method === 'notifications/resources/list_changed' ||
    method === 'notifications/resources/updated'
  ) {
    return 'resources';
  }
  if (method.startsWith('prompts/') || method === 'notifications/prompts/list_changed') {
    return 'prompts';
  }
  if (
    method === 'initialize' ||
    method === 'initialized' ||
    method === 'ping' ||
    method === 'notifications/initialized' ||
    method === 'notifications/cancelled' ||
    method === 'notifications/progress'
  ) {
    return 'lifecycle';
  }
  if (method.startsWith('logging/') || method === 'notifications/message') {
    return 'logging';
  }
  if (method.startsWith('sampling/')) {
    return 'sampling';
  }
  if (method.startsWith('roots/') || method === 'notifications/roots/list_changed') {
    return 'roots';
  }
  if (method.startsWith('completion/')) {
    return 'completion';
  }
  return 'other';
}

export interface McpSemanticMeta {
  toolName?: string;
  resourceUri?: string;
  promptName?: string;
}

export function extractMcpSemanticMeta(msg: JsonRpcRequest): McpSemanticMeta {
  const params = isRecord(msg.params) ? msg.params : undefined;
  if (!params) return {};

  const meta: McpSemanticMeta = {};
  if (msg.method === 'tools/call' && typeof params.name === 'string') {
    meta.toolName = params.name;
  } else if (
    (msg.method === 'resources/read' ||
      msg.method === 'resources/subscribe' ||
      msg.method === 'resources/unsubscribe') &&
    typeof params.uri === 'string'
  ) {
    meta.resourceUri = params.uri;
  } else if (msg.method === 'prompts/get' && typeof params.name === 'string') {
    meta.promptName = params.name;
  }
  return meta;
}

export function extractToolError(response: JsonRpcResponse): { isToolError: boolean; message?: string } {
  if (!isRecord(response.result)) {
    return { isToolError: false };
  }
  if (response.result.isError !== true) {
    return { isToolError: false };
  }

  let message = 'Tool returned isError: true';
  if (Array.isArray(response.result.content)) {
    for (const item of response.result.content) {
      if (isRecord(item) && item.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
        message = item.text.trim().slice(0, 280);
        break;
      }
    }
  }
  return { isToolError: true, message };
}

const BASE64_REGEX = /^[A-Za-z0-9+/=_-]+$/;

export function detectBinaryBlob(payload: unknown, depth = 0): boolean {
  if (depth > 8 || payload === null || payload === undefined) return false;
  if (typeof payload === 'string') {
    if (payload.startsWith('data:image/') || payload.startsWith('data:audio/')) {
      return payload.length > 512;
    }
    if (payload.length >= 4096 && !payload.includes(' ') && BASE64_REGEX.test(payload.slice(0, 512))) {
      return true;
    }
    return false;
  }
  if (Array.isArray(payload)) {
    for (const item of payload) {
      if (detectBinaryBlob(item, depth + 1)) return true;
    }
    return false;
  }
  if (isRecord(payload)) {
    if (
      (payload.type === 'image' || payload.type === 'audio') &&
      typeof payload.data === 'string' &&
      payload.data.length > 512
    ) {
      return true;
    }
    for (const value of Object.values(payload)) {
      if (detectBinaryBlob(value, depth + 1)) return true;
    }
  }
  return false;
}

export class NdjsonLineSplitter {
  private buffer = '';
  private readonly decoder = new StringDecoder('utf8');

  push(chunk: string | Buffer): string[] {
    this.buffer += typeof chunk === 'string' ? this.decoder.end() + chunk : this.decoder.write(chunk);
    return this.drainLines();
  }

  flush(): string[] {
    this.buffer += this.decoder.end();
    const lines = this.drainLines();
    const remaining = this.buffer.replace(/\r$/, '').trim();
    this.buffer = '';
    if (remaining) {
      lines.push(remaining);
    }
    return lines;
  }

  private drainLines(): string[] {
    const lines: string[] = [];
    let newlineIndex = this.buffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.length > 0) {
        lines.push(line);
      }
      newlineIndex = this.buffer.indexOf('\n');
    }
    return lines;
  }
}
