import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so a build runs from any path: a sub-folder, GitHub Pages, a sandboxed frame.
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  // The engine loads its own .wasm by URL; pre-bundling breaks that URL.
  optimizeDeps: { exclude: ['@relate/relate-wasm'] },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 30_000 },
});
