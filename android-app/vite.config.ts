// Builds the app's page and its worker from the extension's own source. Nothing in extension/ is changed for the app.
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, 'web');
const extension = resolve(import.meta.dirname, '../extension');
const testnetOnly = process.env.STEQ_TESTNET_ONLY === '1';
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')) as { version: string };

/** Takes mainnet out of the two places where the screens offer it. The worker refuses it as well. */
const trial: Plugin = {
  name: 'steq-testnet-only',
  enforce: 'pre',
  transform(code, id) {
    const cut = (from: string, to: string) => {
      if (code.split(from).length !== 2) throw new Error(`the trial build no longer fits ${id}`);
      return code.replace(from, to);
    };
    if (id.endsWith('/ui/screens/Home.tsx')) return cut('            <option value="mainnet">Mainnet</option>\n', '');
    if (id.endsWith('/ui/screens/Settings.tsx')) return cut("{(['mainnet', 'testnet'] as NetworkName[]).map((n) => (", "{(['testnet'] as NetworkName[]).map((n) => (");
  },
};

/** Tailwind looks for class names under this folder. The screens are in the extension's, so it is told to look there too. */
const classes: Plugin = {
  name: 'steq-classes',
  enforce: 'pre',
  transform: (code, id) => (id.endsWith('/src/ui/styles.css') ? `${code}\n@source "../";\n` : undefined),
};

export default defineConfig(({ mode }) => ({
  root,
  base: './',
  publicDir: mode === 'worker' ? false : resolve(root, 'public'),
  plugins: mode === 'worker' ? [] : [classes, ...(testnetOnly ? [trial] : []), react(), tailwindcss()],
  define: { __VERSION__: JSON.stringify(`${version} (Android ${testnetOnly ? 'test' : 'beta'})`), __TESTNET_ONLY__: JSON.stringify(testnetOnly) },
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: mode !== 'worker',
    target: 'chrome138',
    sourcemap: false,
    modulePreload: { polyfill: false },
    rollupOptions:
      mode === 'worker'
        ? { input: resolve(root, 'worker.ts'), output: { format: 'es', entryFileNames: 'worker.js', inlineDynamicImports: true } }
        : { input: resolve(root, 'index.html') },
  },
  server: { fs: { allow: [root, extension] } },
}));
