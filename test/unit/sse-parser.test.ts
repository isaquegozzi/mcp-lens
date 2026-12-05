import { describe, expect, it } from 'vitest';
import { rewriteLegacyEndpointChunk, SseParser } from '../../src/proxy/sse-parser.js';

describe('SseParser', () => {
  it('parses chunked SSE events including multiline data and comments', () => {
    const parser = new SseParser();
    const ev1 = parser.push(': keepalive\nevent: message\nid: 42\ndata: {"jsonrpc":');
    expect(ev1).toEqual([]);

    const ev2 = parser.push('"2.0"}\r\ndata: second-line\r\n\r\nevent: endpoint\ndata: /messages?sid=1\n\n');
    expect(ev2).toEqual([
      { event: 'message', id: '42', data: '{"jsonrpc":"2.0"}\nsecond-line' },
      { event: 'endpoint', id: '42', data: '/messages?sid=1' },
    ]);
  });

  it('rewrites legacy absolute endpoint URLs to the local proxy origin', () => {
    const chunk = 'event: endpoint\ndata: https://upstream.example.com/messages?sessionId=abc\n\n';
    expect(
      rewriteLegacyEndpointChunk(chunk, 'https://upstream.example.com', 'http://127.0.0.1:4821'),
    ).toBe('event: endpoint\ndata: http://127.0.0.1:4821/messages?sessionId=abc\n\n');
  });
});
