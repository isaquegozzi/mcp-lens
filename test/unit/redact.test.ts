import { describe, expect, it } from 'vitest';
import { REDACTED_VALUE, redactHeaders, redactSecretsDeep } from '../../src/shared/redact.js';

describe('redaction utilities', () => {
  it('redacts sensitive HTTP headers while preserving MCP protocol headers', () => {
    const redacted = redactHeaders({
      authorization: 'Bearer sk-live-secret-123',
      'x-api-key': 'super-secret',
      'mcp-session-id': 'sess-42',
      'mcp-protocol-version': '2025-11-25',
    });

    expect(redacted.authorization).toBe(`Bearer ${REDACTED_VALUE}`);
    expect(redacted['x-api-key']).toBe(REDACTED_VALUE);
    expect(redacted['mcp-session-id']).toBe('sess-42');
    expect(redacted['mcp-protocol-version']).toBe('2025-11-25');
  });

  it('redacts secret keys inside nested JSON payloads', () => {
    const safe = redactSecretsDeep({
      method: 'tools/call',
      params: {
        name: 'deploy',
        arguments: {
          api_key: 'top-secret',
          project: 'mcp-lens',
        },
      },
    });
    expect(safe.params.arguments.api_key).toBe(REDACTED_VALUE);
    expect(safe.params.arguments.project).toBe('mcp-lens');
  });
});
