import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// public/_framework (the .NET WebAssembly sim), public/data (sheets) and public/assets (extracted
// game assets) are produced by tools/, never committed.
// public/game-dev links to the local game install for testing browser extraction: Vite's own
// public copy follows that link and would put the whole install (~120 GB) into dist, where a
// preview or tunnel would serve it. The build copies public itself and leaves it out.
export default defineConfig({
  server: { port: 5173, fs: { strict: false } },
  // A Cloudflare quick tunnel (`cloudflared tunnel --url`) to show a built copy to friends, or
  // `vite preview --host` for other computers on the home network.
  preview: { port: 4173, allowedHosts: ['.trycloudflare.com', '.lan'] },
  build: { target: 'es2022', assetsInlineLimit: 0, copyPublicDir: false },
  plugins: [{
    name: 'copy-public-without-game',
    apply: 'build',
    closeBundle() {
      const from = resolve(__dirname, 'public');
      cpSync(from, resolve(__dirname, 'dist'), {
        recursive: true,
        filter: (src) => resolve(src) !== resolve(from, 'game-dev'),
      });
    },
  }],
});
