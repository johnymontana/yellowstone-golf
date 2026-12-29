import { defineConfig } from 'vitest/config';
import { stamp } from './tools/stamp.ts';

/** For hosts that serve only web formats, see tools/pack.mjs. */
const packed = process.env.PACKED === '1';

export default defineConfig({
  // Relative URLs, so a build runs from any path: a sub-folder, GitHub Pages, a sandboxed frame.
  base: './',
  plugins: [stamp(packed)],
  define: {
    __PACKED__: JSON.stringify(packed),
    // Vercel counts visits to the builds it makes itself, see src/visits.ts. Its builds set VERCEL.
    __VISITS__: JSON.stringify(process.env.VERCEL === '1' && !packed),
  },
  worker: {
    format: 'es',
    rollupOptions: packed
      ? { output: { entryFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' } }
      : {},
  },
  build: {
    target: 'es2023',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
    // The packed build is replaced file by file on its host, which keeps versions apart itself: plain names.
    rollupOptions: packed
      ? {
          output: {
            entryFileNames: 'assets/[name].js',
            chunkFileNames: 'assets/[name].js',
            assetFileNames: 'assets/[name][extname]',
          },
        }
      : {},
  },
  // The engine loads its own .wasm by URL; pre-bundling breaks that URL.
  optimizeDeps: { exclude: ['@relate/relate-wasm'] },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 60_000 },
});
