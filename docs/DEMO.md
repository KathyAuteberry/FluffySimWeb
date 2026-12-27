# Showing the web sim to friends

A Cloudflare quick tunnel gives a temporary public `https://….trycloudflare.com` address that
serves the built page from this computer. No account, no multiplayer relay needed.

## 1. Build

```bash
cd ~/Projekty/KathyAuteberry/FluffySimWeb/web
npm run build:local
```

`npm run build` is the public one, and refuses until the source repository is public (README, “Licence
and source”). Whoever you show a local build to is still owed the source.

If it says the extractor or the list has changed, run what it names, then build again.

The last line has to say `No game files in the build`. If the build finds any, it fails and deletes
itself. It is about 90 MB, nearly all of it the .NET runtime and libraries.

## 2. Serve the build

In its own terminal; leave it running.

```bash
cd ~/Projekty/KathyAuteberry/FluffySimWeb/web
npx vite preview --host 127.0.0.1 --port 4173
```

Open http://localhost:4173 here first. A browser that hasn't been there yet asks which fight you want and for
your game folder; after the extraction that fight starts.

## 3. Start the tunnel

In a second terminal; leave it running.

```bash
cloudflared tunnel --url http://localhost:4173
```

After a few seconds it prints a line like
`https://some-random-words.trycloudflare.com`. Send that link to your friends.

## Things to know

- **Everyone needs their own game.** The page carries no Square Enix files (only the first 64 bytes of some, which the
  game's server sends for one duty, see "Game data" in the README). Each visitor picks their
  own FINAL FANTASY XIV folder, on a computer that has the game installed. The page reads the
  models, effects, music and game text of the fight they start and keeps them in that browser. Nothing is
  uploaded. Starting another fight later adds only what that one still lacks.
- **What it takes:** about 3 minutes and 350 MB for the first fight on a fast computer, then 10 to 80 MB and up to a
  minute for another one of the same instance, and one to two minutes for the first of another instance. All 108
  fights in the menu take about 2.3 GB and an estimated quarter of an hour. Up to 3 GB of free memory, with the tab kept in front.
  Later visits start straight away. After an update of the page only new or changed files are made; after a
  patch of the game the old ones still work, and the page offers new ones.
- **Browsers:** current Chrome, Edge, Vivaldi and other Chromium browsers, Firefox and Safari on a
  computer can all pick a folder. Only Chromium has been tried. Phones and tablets have no game folder to pick.
  Chromium browsers ask whether to "upload" the files; that is their word for letting a page read them.
- **First load:** about 90 MB for the .NET runtimes; later loads come from the browser's cache.
- **The source has to be on offer.** FluffySim, Dalamud and this page are under the AGPL: whoever
  uses the page over a network may ask for its source code. `licenses.txt` lists every part.
- **The address changes** every time `cloudflared` starts. If you restart it, send the new link.
- **Your upload speed is the limit.** Several friends loading at once will be slow.
- **Code changes** need step 1 again; the preview server picks up the new build on reload.
- **The preview server only accepts** `localhost`, `*.trycloudflare.com` and `*.lan` host
  names (`web/vite.config.ts`).

## Afterwards

Stop both terminals with Ctrl+C. The tunnel address stops working immediately.

If you opened the firewall for the home network earlier, close it again:

```bash
sudo ufw delete allow from <other-computer> to any port 4173 proto tcp
```

## Home network instead

Over plain `http://<this-computer>.lan:4173` the page can't work: browsers only let a page store files over
https or on `localhost`. It says so and keeps the button off. Use the tunnel above, or forward the port
from the other computer (it needs SSH access to this one) and open http://localhost:4173 there:

```bash
ssh -N -L 4173:localhost:4173 <user>@<this-computer>
```
