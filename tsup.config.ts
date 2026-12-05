import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: { cli: 'src/cli/index.ts' },
    format: ['esm'],
    target: 'node22',
    platform: 'node',
    outDir: 'dist',
    clean: false,
    sourcemap: true,
    splitting: false,
    banner: {
      js: '#!/usr/bin/env node',
    },
  },
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    target: 'node22',
    platform: 'node',
    outDir: 'dist',
    dts: true,
    clean: false,
    sourcemap: true,
    splitting: false,
  },
]);
