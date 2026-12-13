import { defineConfig } from 'vite';

// public/_framework (the .NET WebAssembly sim), public/data (sheets) and public/assets (extracted
// game assets) are produced by tools/, never committed.
export default defineConfig({
  server: { port: 5173, fs: { strict: false } },
  // A Cloudflare quick tunnel (`cloudflared tunnel --url`) to show a built copy to friends.
  preview: { port: 4173, allowedHosts: ['.trycloudflare.com'] },
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
