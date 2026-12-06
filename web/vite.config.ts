import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const webDir = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(webDir, '..');
const DEV_API_ORIGIN = 'http://127.0.0.1:4820';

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
      '/api': {
        target: DEV_API_ORIGIN,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('origin') !== undefined) {
              proxyReq.setHeader('origin', DEV_API_ORIGIN);
            }
          });
        },
      },
      '/ws': {
        target: 'ws://127.0.0.1:4820',
        ws: true,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReqWs', (proxyReq) => {
            if (proxyReq.getHeader('origin') !== undefined) {
              proxyReq.setHeader('origin', DEV_API_ORIGIN);
            }
          });
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('origin') !== undefined) {
              proxyReq.setHeader('origin', DEV_API_ORIGIN);
            }
          });
        },
      },
    },
  },
  build: {
    outDir: resolve(rootDir, 'dist/web'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
