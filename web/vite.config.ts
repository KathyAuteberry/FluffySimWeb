import { defineConfig } from 'vite';
import { shipPlugin } from './ship.mjs';

// public/_framework (the .NET WebAssembly sim), public/data and public/assets (extracted game
// assets) are produced by tools/, never committed. public/game-dev links to the local game install
// for testing browser extraction. The development server serves all of that, to this computer only;
// ship.mjs decides what of it a build may contain: no Square Enix files.
export default defineConfig({
  server: { port: 5173, host: 'localhost', fs: { strict: false } },
  // A Cloudflare quick tunnel (`cloudflared tunnel --url`) to show a built copy to friends, or
  // `vite preview --host` for other computers on the home network.
  preview: { port: 4173, allowedHosts: ['.trycloudflare.com', '.lan'] },
  build: { target: 'es2022', assetsInlineLimit: 0, copyPublicDir: false },
  worker: { format: 'es' },
  plugins: [shipPlugin(import.meta.dirname)],
});
