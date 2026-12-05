import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const webDir = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(webDir, '..');

export default defineConfig({
  root: webDir,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@shared': resolve(rootDir, 'src/shared'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4820',
      '/ws': {
        target: 'ws://127.0.0.1:4820',
        ws: true,
      },
    },
  },
  build: {
    outDir: resolve(rootDir, 'dist/web'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
