import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Renderer-only Vite build. The Electron main/preload bundles are built with esbuild (scripts/build.mjs).
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    sourcemap: false,
  },
});
