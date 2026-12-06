import { describe, expect, it } from 'vitest';
import {
  NdjsonLineSplitter,
  categorizeMethod,
  detectBinaryBlob,
  extractMcpSemanticMeta,
  extractToolError,
  parseJsonRpcPayload,
} from '../../src/core/jsonrpc.js';

describe('jsonrpc utilities', () => {
  it('parses single and batched JSON-RPC payloads while ignoring malformed JSON', () => {
    const single = parseJsonRpcPayload('{"jsonrpc":"2.0","id":1,"method":"tools/list"}');
    expect(single).toHaveLength(1);

    const batch = parseJsonRpcPayload(
      JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
      ]),
    );
    expect(batch).toHaveLength(2);

    expect(parseJsonRpcPayload('{not json')).toEqual([]);
  });

  it('categorizes MCP methods accurately', () => {
    expect(categorizeMethod('tools/call')).toBe('tools');
    expect(categorizeMethod('resources/read')).toBe('resources');
    expect(categorizeMethod('prompts/get')).toBe('prompts');
    expect(categorizeMethod('initialize')).toBe('lifecycle');
    expect(categorizeMethod('notifications/message')).toBe('logging');
    expect(categorizeMethod('sampling/createMessage')).toBe('sampling');
    expect(categorizeMethod('custom/foo')).toBe('other');
  });

  it('extracts tool, resource, and prompt semantic metadata', () => {
    expect(
      extractMcpSemanticMeta({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'read_file', arguments: { path: '/tmp/a' } },
      }),
    ).toEqual({ toolName: 'read_file' });

    expect(
      extractMcpSemanticMeta({
        jsonrpc: '2.0',
        id: 2,
        method: 'resources/read',
        params: { uri: 'file:///README.md' },
      }),
    ).toEqual({ resourceUri: 'file:///README.md' });

    expect(
      extractMcpSemanticMeta({
        jsonrpc: '2.0',
        id: 3,
        method: 'prompts/get',
        params: { name: 'summarize' },
      }),
    ).toEqual({ promptName: 'summarize' });
  });

  it('detects MCP tool-level isError responses', () => {
    const res = extractToolError({
      jsonrpc: '2.0',
      id: 4,
      result: {
        isError: true,
        content: [{ type: 'text', text: 'Permission denied reading /etc/shadow' }],
      },
    });
    expect(res).toEqual({
      isToolError: true,
      message: 'Permission denied reading /etc/shadow',
    });
  });

  it('detects base64 binary blobs in MCP content payloads', () => {
    const fakePng = 'A'.repeat(2048);
    expect(
      detectBinaryBlob({
        content: [{ type: 'image', mimeType: 'image/png', data: fakePng }],
      }),
    ).toBe(true);
    expect(
      detectBinaryBlob({
        content: [{ type: 'text', text: 'Short plain text response' }],
      }),
    ).toBe(false);
  });

  it('splits chunked NDJSON streams cleanly across boundaries', () => {
    const splitter = new NdjsonLineSplitter();
    expect(splitter.push('{"a":1}\r\n{"b":')).toEqual(['{"a":1}']);
    expect(splitter.push('2}\n{"c":3}')).toEqual(['{"b":2}']);
    expect(splitter.flush()).toEqual(['{"c":3}']);
  });

  it('decodes multi-byte UTF-8 sequences split across Buffer chunks without U+FFFD corruption', () => {
    const splitter = new NdjsonLineSplitter();
    const line1 = '{"text":"olá café 🚀🧪 中文 €"}';
    const line2 = '{"emoji":"🎯✨","accent":"coração"}';
    const full = Buffer.from(`${line1}\n${line2}`, 'utf8');

    // Push 1 byte at a time so every multi-byte UTF-8 character is split across chunks
    const emitted: string[] = [];
    for (let i = 0; i < full.length; i += 1) {
      emitted.push(...splitter.push(full.subarray(i, i + 1)));
    }
    emitted.push(...splitter.flush());

    expect(emitted).toEqual([line1, line2]);
    for (const line of emitted) {
      expect(line).not.toContain('\uFFFD');
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it('flushes multi-byte UTF-8 trailing characters split mid-codepoint and resets cleanly after EOF', () => {
    const splitter = new NdjsonLineSplitter();
    // "🚀" is 4 UTF-8 bytes: F0 9F 9A 80; "é" is 2 bytes: C3 A9
    const payload = Buffer.from('{"msg":"café 🚀"}', 'utf8');
    const accentStart = payload.indexOf(0xc3);
    const rocketStart = payload.indexOf(0xf0);

    expect(splitter.push(payload.subarray(0, accentStart + 1))).toEqual([]);
    expect(splitter.push(payload.subarray(accentStart + 1, rocketStart + 2))).toEqual([]);
    expect(splitter.push(payload.subarray(rocketStart + 2))).toEqual([]);
    expect(splitter.flush()).toEqual(['{"msg":"café 🚀"}']);

    // Truncated bytes at EOF should flush cleanly and leave splitter usable for new frames
    expect(splitter.push(Buffer.from([0xf0, 0x9f]))).toEqual([]);
    const truncated = splitter.flush();
    expect(truncated).toHaveLength(1);
    expect(splitter.push(Buffer.from('{"ok":true}\n', 'utf8'))).toEqual(['{"ok":true}']);
  });

  it('flushes incomplete UTF-8 decoder state when a string chunk follows an incomplete Buffer chunk', () => {
    const splitter = new NdjsonLineSplitter();
    // Incomplete 4-byte emoji prefix [F0 9F] followed by a string line and then a fresh UTF-8 Buffer line
    expect(splitter.push(Buffer.from([0xf0, 0x9f]))).toEqual([]);
    const mixedLines = splitter.push('{"first":1}\n');
    expect(mixedLines).toHaveLength(1);
    expect(mixedLines[0]).toContain('{"first":1}');

    // Subsequent Buffer frame must NOT be corrupted by leftover decoder bytes
    const nextLines = splitter.push(Buffer.from('{"second":"🚀 café"}\n', 'utf8'));
    expect(nextLines).toEqual(['{"second":"🚀 café"}']);
    expect(nextLines[0]).not.toContain('\uFFFD');
    expect(JSON.parse(nextLines[0]!)).toEqual({ second: '🚀 café' });
  });
});
