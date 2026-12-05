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
});
