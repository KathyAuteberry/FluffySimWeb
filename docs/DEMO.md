# Showing the web sim to friends

A Cloudflare quick tunnel gives a temporary public `https://….trycloudflare.com` address that
serves the built page from this computer. No account, no multiplayer relay needed.

## 1. Build

```bash
cd ~/Projekty/KathyAuteberry/FluffySimWeb/web
npm run build
```

The last line has to say `No game files in the build`. If the build finds any, it fails and deletes
itself. It is about 116 MB, nearly all of it the .NET runtime and libraries.

## 2. Serve the build

In its own terminal; leave it running.

```bash
cd ~/Projekty/KathyAuteberry/FluffySimWeb/web
npx vite preview --host 127.0.0.1 --port 4173
```

Open http://localhost:4173 here first. A browser that hasn't been there yet asks for your game files;
after the extraction a run starts.

## 3. Start the tunnel

In a second terminal; leave it running.

```bash
cloudflared tunnel --url http://localhost:4173
```

After a few seconds it prints a line like
`https://some-random-words.trycloudflare.com`. Send that link to your friends.

## Things to know

- **Everyone needs their own game.** The page carries no Square Enix files. Each visitor picks their
  own FINAL FANTASY XIV folder once, on a computer that has the game installed. The page reads the
  models, effects, music and game text from it and keeps them in that browser. Nothing is uploaded.
- **What it takes:** a few minutes, about 400 MB of disk and up to 3 GB of free memory, with the tab
  kept in front. Later visits start straight away. After a new version of the extractor the page
  asks for the folder again.
- **Browsers:** current Chrome, Edge, Vivaldi and other Chromium browsers, Firefox and Safari on a
  computer can all pick a folder. Only Chromium has been tried. Phones and tablets have no game folder to pick.
  Chromium browsers ask whether to "upload" the files; that is their word for letting a page read them.
- **First load:** about 116 MB for the .NET runtimes; later loads come from the browser's cache.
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
