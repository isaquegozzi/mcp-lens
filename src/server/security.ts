import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface LoopbackValidationResult {
  ok: boolean;
  reason?: string;
}

export interface LoopbackRequestCheckInput {
  method: string;
  url: string;
  rawUrl?: string;
  headers: IncomingHttpHeaders;
  rawHeaders?: readonly string[];
  port: number;
  bindHost?: string;
  isWebSocket?: boolean;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const SINGLETON_SECURITY_HEADERS = new Set(['host', 'origin', 'sec-fetch-site']);

function normalizeBindHost(bindHost?: string): string {
  const trimmed = (bindHost ?? '127.0.0.1').trim().toLowerCase();
  if (!trimmed) return '127.0.0.1';
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function formatHostForUrl(host: string): string {
  const trimmed = host.trim();
  if (!trimmed) return '127.0.0.1';
  const unbracketed =
    trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  const lower = unbracketed.toLowerCase();
  if (lower === '0.0.0.0') return '127.0.0.1';
  if (lower === '::') return '[::1]';
  if (unbracketed.includes(':')) return `[${unbracketed}]`;
  return unbracketed;
}

function isWildcardBindHost(normalizedHost: string): boolean {
  return normalizedHost === '0.0.0.0' || normalizedHost === '::';
}

function isLoopbackBindHost(normalizedHost: string): boolean {
  return normalizedHost === '127.0.0.1' || normalizedHost === 'localhost' || normalizedHost === '::1';
}

function parseHostAndPort(
  rawHost: string,
  defaultPort: number,
): { hostname: string; port: number; isIpv6Literal: boolean } | null {
  if (!rawHost || /\s/.test(rawHost)) return null;
  const lower = rawHost.toLowerCase();

  if (lower.startsWith('[')) {
    const closeIdx = lower.indexOf(']');
    if (closeIdx <= 1) return null;
    const ipv6 = lower.slice(1, closeIdx);
    if (isIP(ipv6) !== 6) return null;
    const rest = lower.slice(closeIdx + 1);
    if (rest === '') {
      return { hostname: ipv6, port: defaultPort, isIpv6Literal: true };
    }
    if (!rest.startsWith(':')) return null;
    const portStr = rest.slice(1);
    if (!/^\d+$/.test(portStr) || (portStr.length > 1 && portStr.startsWith('0'))) return null;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { hostname: ipv6, port, isIpv6Literal: true };
  }

  const colonIdx = lower.indexOf(':');
  if (colonIdx === -1) {
    return { hostname: lower, port: defaultPort, isIpv6Literal: false };
  }
  if (lower.indexOf(':', colonIdx + 1) !== -1) return null;
  const hostname = lower.slice(0, colonIdx);
  const portStr = lower.slice(colonIdx + 1);
  if (!hostname || !/^\d+$/.test(portStr) || (portStr.length > 1 && portStr.startsWith('0'))) {
    return null;
  }
  const port = Number(portStr);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { hostname, port, isIpv6Literal: false };
}

function isValidNumericIpHostForPort(rawHost: string, port: number): boolean {
  const parsed = parseHostAndPort(rawHost, 80);
  if (!parsed || parsed.port !== port) return false;
  if (parsed.isIpv6Literal) {
    return isIP(parsed.hostname) === 6;
  }
  return isIP(parsed.hostname) === 4;
}

function isOriginFormUrl(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//');
}

function findDuplicateSecurityHeader(rawHeaders: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const name = rawHeaders[i]?.trim().toLowerCase();
    if (!name || !SINGLETON_SECURITY_HEADERS.has(name)) continue;
    const next = (counts.get(name) ?? 0) + 1;
    if (next > 1) return name;
    counts.set(name, next);
  }
  return null;
}

export function getAllowedLoopbackHosts(port: number, bindHost?: string): Set<string> {
  const hosts = new Set<string>([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
  ]);
  if (port === 80) {
    hosts.add('127.0.0.1');
    hosts.add('localhost');
    hosts.add('[::1]');
  }

  const normalized = normalizeBindHost(bindHost);
  if (!isLoopbackBindHost(normalized) && !isWildcardBindHost(normalized)) {
    const formatted = normalized.includes(':') ? `[${normalized}]` : normalized;
    hosts.add(`${formatted}:${port}`);
    if (port === 80) {
      hosts.add(formatted);
    }
  }

  return hosts;
}

export function getAllowedLoopbackOrigins(port: number, bindHost?: string): Set<string> {
  const origins = new Set<string>([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
  ]);
  if (port === 80) {
    origins.add('http://127.0.0.1');
    origins.add('http://localhost');
    origins.add('http://[::1]');
  }

  const normalized = normalizeBindHost(bindHost);
  if (!isLoopbackBindHost(normalized) && !isWildcardBindHost(normalized)) {
    const formatted = normalized.includes(':') ? `[${normalized}]` : normalized;
    origins.add(`http://${formatted}:${port}`);
    if (port === 80) {
      origins.add(`http://${formatted}`);
    }
  }

  return origins;
}

function isHostAllowed(rawHost: string, port: number, bindHost?: string): boolean {
  const lower = rawHost.toLowerCase();
  if (getAllowedLoopbackHosts(port, bindHost).has(lower)) {
    return true;
  }
  const normalized = normalizeBindHost(bindHost);
  if (isWildcardBindHost(normalized)) {
    return isValidNumericIpHostForPort(lower, port);
  }
  return false;
}

function isOriginAllowed(rawOrigin: string, port: number, bindHost?: string): boolean {
  const lower = rawOrigin.toLowerCase();
  if (getAllowedLoopbackOrigins(port, bindHost).has(lower)) {
    return true;
  }
  const normalized = normalizeBindHost(bindHost);
  if (isWildcardBindHost(normalized) && lower.startsWith('http://')) {
    const authority = lower.slice('http://'.length);
    return isValidNumericIpHostForPort(authority, port);
  }
  return false;
}

export function validateLoopbackRequest(input: LoopbackRequestCheckInput): LoopbackValidationResult {
  const { method, url, rawUrl, headers, rawHeaders, port, bindHost, isWebSocket } = input;

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return { ok: false, reason: 'Server bound port is unavailable.' };
  }

  if (!isOriginFormUrl(url) || (rawUrl !== undefined && !isOriginFormUrl(rawUrl))) {
    return {
      ok: false,
      reason: 'Forbidden request target: only origin-form URLs are allowed.',
    };
  }

  if (rawHeaders !== undefined) {
    const duplicate = findDuplicateSecurityHeader(rawHeaders);
    if (duplicate) {
      return {
        ok: false,
        reason: `Forbidden duplicate ${duplicate} header.`,
      };
    }
  }

  const rawHost = headers.host;
  if (typeof rawHost !== 'string' || rawHost.length === 0) {
    return { ok: false, reason: 'Missing Host header.' };
  }

  if (!isHostAllowed(rawHost, port, bindHost)) {
    return {
      ok: false,
      reason: 'Forbidden Host header: only allowed bound hosts on the active port are permitted.',
    };
  }

  const rawOrigin = headers.origin;
  if (rawOrigin !== undefined) {
    if (typeof rawOrigin !== 'string' || !isOriginAllowed(rawOrigin, port, bindHost)) {
      return {
        ok: false,
        reason: 'Forbidden Origin header: cross-origin requests are not allowed.',
      };
    }
  }

  const pathname = url.split('?')[0] ?? '/';
  const isApi = pathname === '/api' || pathname.startsWith('/api/');
  const isWs =
    Boolean(isWebSocket) ||
    pathname === '/ws' ||
    pathname.startsWith('/ws/') ||
    (typeof headers.upgrade === 'string' && headers.upgrade.toLowerCase() === 'websocket');
  const isMutating = MUTATING_METHODS.has(method.toUpperCase());

  const rawSecFetchSite = headers['sec-fetch-site'];
  if (rawSecFetchSite !== undefined) {
    if (typeof rawSecFetchSite !== 'string') {
      return { ok: false, reason: 'Forbidden Sec-Fetch-Site header.' };
    }
    const secFetchSite = rawSecFetchSite.trim().toLowerCase();
    if (isWs && secFetchSite !== 'same-origin') {
      return { ok: false, reason: 'Forbidden cross-origin WebSocket request.' };
    }
    if (isMutating && secFetchSite !== 'same-origin') {
      return { ok: false, reason: 'Forbidden cross-origin mutating request.' };
    }
    if (isApi && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return { ok: false, reason: 'Forbidden cross-origin API request.' };
    }
  }

  return { ok: true };
}

export function rejectLoopbackRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  reason: string | undefined,
  isWebSocket: boolean,
): FastifyReply | void {
  const payload = { ok: false, error: reason ?? 'Forbidden' };
  if (isWebSocket) {
    const body = JSON.stringify(payload);
    const socket = request.raw.socket;
    reply.hijack();
    reply.raw.writeHead(403, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(body)),
      'x-frame-options': 'DENY',
      'content-security-policy': "frame-ancestors 'none'",
      connection: 'close',
    });
    reply.raw.end(body, () => {
      if (socket && !socket.destroyed) {
        socket.end();
        const forceCloseTimer = setTimeout(() => {
          if (!socket.destroyed) {
            socket.destroy();
          }
        }, 250);
        forceCloseTimer.unref();
        socket.once('close', () => clearTimeout(forceCloseTimer));
      }
    });
    return;
  }
  return reply.code(403).send(payload);
}
