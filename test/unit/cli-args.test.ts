import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../../src/cli/args.js';

describe('CLI argument parser', () => {
  it('parses shorthand stdio mode and preserves wrapped MCP flags verbatim after --', () => {
    const parsed = parseCliArgs([
      '--ui-port',
      '4900',
      '--bloat-tool-tokens',
      '400',
      '--',
      'npx',
      '-y',
      '@modelcontextprotocol/server-filesystem',
      '--readonly',
      '/tmp',
    ]);
    expect(parsed.kind).toBe('stdio');
    if (parsed.kind === 'stdio') {
      expect(parsed.command).toBe('npx');
      expect(parsed.args).toEqual(['-y', '@modelcontextprotocol/server-filesystem', '--readonly', '/tmp']);
      expect(parsed.options.uiPort).toBe(4900);
      expect(parsed.options.thresholds.toolSchemaWarning).toBe(400);
    }
  });

  it('parses proxy mode with repeatable headers', () => {
    const parsed = parseCliArgs([
      'proxy',
      '--target',
      'https://mcp.example.com/mcp',
      '--proxy-port',
      '5001',
      '-H',
      'Authorization: Bearer abc',
      '-H',
      'X-Tenant: acme',
    ]);
    expect(parsed.kind).toBe('proxy');
    if (parsed.kind === 'proxy') {
      expect(parsed.targetUrl).toBe('https://mcp.example.com/mcp');
      expect(parsed.proxyPort).toBe(5001);
      expect(parsed.headers).toEqual({
        Authorization: 'Bearer abc',
        'X-Tenant': 'acme',
      });
    }
  });

  it('parses inspect and demo subcommands', () => {
    const inspect = parseCliArgs(['inspect', './trace.json', '--open']);
    expect(inspect.kind).toBe('inspect');
    if (inspect.kind === 'inspect') {
      expect(inspect.filePath).toBe('./trace.json');
      expect(inspect.options.open).toBe(true);
    }

    const demo = parseCliArgs(['demo', '--heuristic', '--no-redact']);
    expect(demo.kind).toBe('demo');
    if (demo.kind === 'demo') {
      expect(demo.options.tokenizerMode).toBe('heuristic');
      expect(demo.options.redact).toBe(false);
    }
  });
});
