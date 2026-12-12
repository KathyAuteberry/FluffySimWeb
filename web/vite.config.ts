import { defineConfig } from 'vite';

// public/_framework (the .NET WebAssembly sim), public/data (sheets) and public/assets (extracted
// game assets) are produced by tools/, never committed.
export default defineConfig({
  server: { port: 5173, fs: { strict: false } },
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
