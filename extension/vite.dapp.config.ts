import { defineConfig } from "vite";
import { resolve } from "node:path";

// The content script and the in-page script are classic scripts (no modules),
// one self-contained file each. Build with --mode content or --mode inpage.
const root = resolve(import.meta.dirname);

export default defineConfig(({ mode }) => {
  const entry = mode === "inpage" ? "inpage" : "content";
  return {
    root,
    publicDir: false,
    build: {
      outDir: resolve(root, "dist"),
      emptyOutDir: false,
      target: "chrome116",
      sourcemap: false,
      rollupOptions: {
        input: resolve(root, `src/dapp/${entry}.ts`),
        output: {
          format: "iife",
          entryFileNames: `${entry}.js`,
          inlineDynamicImports: true,
        },
      },
    },
  };
});
