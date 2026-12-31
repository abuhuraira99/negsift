import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Two builds come from the same source.
 * - "browser": everything runs on the visitor's own computer, so it can be hosted as plain files.
 * - "server": the screens talk to the API in server.ts.
 */
export default defineConfig(({ mode }) => {
  const runsIn = mode === 'server' ? 'server' : 'browser';
  return {
    root: import.meta.dirname,
    base: './',
    define: { __RUNS_IN__: JSON.stringify(runsIn) },
    plugins: [react()],
    worker: {
      format: 'es',
      rollupOptions: {
        onLog: (level, log, handler) =>
          log.code === 'EVAL' || /externalized for browser/.test(log.message)
            ? undefined
            : handler(level, log),
      },
    },
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
    build: {
      outDir: resolve(import.meta.dirname, `dist/${runsIn}`),
      emptyOutDir: true,
      target: 'es2023',
      rollupOptions: {
        // PGlite carries code for Node and an eval it never reaches in a browser. Nothing of ours is hidden here.
        onLog: (level, log, handler) =>
          log.code === 'EVAL' || /externalized for browser/.test(log.message)
            ? undefined
            : handler(level, log),
        input: {
          landing: resolve(import.meta.dirname, 'index.html'),
          work: resolve(import.meta.dirname, 'work/index.html'),
          app: resolve(import.meta.dirname, 'app/index.html'),
        },
      },
    },
    server: {
      port: 5180,
      strictPort: true,
      ...(runsIn === 'server' ? { proxy: { '/api': 'http://localhost:5181' } } : {}),
    },
    preview: { port: 5182, strictPort: true },
  };
});
