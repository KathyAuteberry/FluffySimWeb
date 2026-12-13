# Showing the web sim to friends

A Cloudflare quick tunnel gives a temporary public `https://….trycloudflare.com` address that
serves the built page from this computer. No account, no multiplayer relay needed.

## 1. Build

```bash
cd ~/Projekty/KathyAuteberry/FluffySimWeb/web
npm run build
```

Check that the game install did not end up in the build: the folder should be about 580 MB and
have no `game-dev` inside.

```bash
du -sh dist && ls dist | grep game-dev || echo "ok, no game-dev"
```

## 2. Serve the build

In its own terminal; leave it running.

```bash
cd ~/Projekty/KathyAuteberry/FluffySimWeb/web
npx vite preview --host 127.0.0.1 --port 4173
```

Open http://localhost:4173 here first and make sure a run starts.

## 3. Start the tunnel

In a second terminal; leave it running.

```bash
cloudflared tunnel --url http://localhost:4173
```

After a few seconds it prints a line like
`https://some-random-words.trycloudflare.com`. Send that link to your friends.

## Things to know

- **Share the link privately.** The page carries Square Enix's game assets (models, effects,
  music) extracted from your install. Anyone with the link can download them while the tunnel
  runs, so give it to friends only, never post it publicly.
- **First load is heavy.** Each visitor downloads roughly 100–200 MB (the .NET runtime alone
  is about 90 MB). Expect a minute on a slow connection; later loads come from their cache.
- **The address changes** every time `cloudflared` starts. If you restart it, send the new link.
- **Your upload speed is the limit.** Several friends loading at once will be slow.
- **Code changes** need step 1 again; the preview server picks up the new build on reload.
- **The preview server only accepts** `localhost`, `*.trycloudflare.com` and `*.lan` host
  names (`web/vite.config.ts`).

## Afterwards

Stop both terminals with Ctrl+C. The tunnel address stops working immediately.

If you opened the firewall for the home network:

```bash
sudo ufw delete allow from <other-computer> to any port 4173 proto tcp
```

## Home network instead

For a computer on the same network, no tunnel is needed: serve with `--host` instead of
`--host 127.0.0.1`, allow it through the firewall, and open http://<this-computer>.lan:4173 there.

```bash
npx vite preview --host --port 4173
```

```bash
sudo ufw allow from <other-computer> to any port 4173 proto tcp
```
