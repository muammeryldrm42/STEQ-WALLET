import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The service worker is built on its own as one self-contained file:
// Chrome forbids dynamic import() inside extension service workers.
const root = resolve(import.meta.dirname);

export default defineConfig({
  root,
  publicDir: false,
  build: {
    outDir: resolve(root, 'dist'),
    emptyOutDir: false,
    target: 'chrome116',
    sourcemap: false,
    rollupOptions: {
      input: resolve(root, 'src/background/index.ts'),
      output: {
        format: 'es',
        entryFileNames: 'background.js',
        inlineDynamicImports: true,
      },
    },
  },
});
