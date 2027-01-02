# Putting the page online

`https://play.fluffysim.net` is Cloudflare's free static hosting (Workers static assets) without any server program.
The settings are in `web/wrangler.jsonc`.

**A finished build is uploaded; Cloudflare doesn't build it.** A build needs Dalamud's reference assemblies and
`needs.json`, which only an installed game can produce, so neither Cloudflare nor a GitHub Action can make one.
A push to GitHub therefore changes nothing online.

## Deploying again

1. After changes to FluffySim, `sim/` or the extractor, make the parts a build is put together from. Commit FluffySim
   first: the build records its commit.

   ```bash
   tools/sync-sim.sh
   ```

   ```bash
   tools/sync-extract.sh
   ```

   `tools/extract.sh ""` as well when fights or the extractor changed (about half an hour). If only the extractor
   changed, the fights needn't be played again:

   ```bash
   dotnet run --project tools/Extract/Extract.csproj -c Debug -- dump web/public/data/dump
   ```

2. Commit, and push both repositories: `npm run build` refuses while the commit of either isn't in its public
   GitHub repository, because visitors are owed that source (README, “Licence and source”).
3. In `web/`, build, check and upload. **This goes live at once, for everybody:**

   ```bash
   FSW_SOURCE_IS_PUBLIC=1 npm run deploy
   ```

Visitors keep the files they extracted. After an update the page asks them only for those that changed.

To go back, `npx wrangler@4.177.0 rollback` in `web/`. To take the page off the internet, `npx wrangler@4.177.0 delete`.

## Test versions

`https://next.fluffysim.net` is a copy of its own (`web/wrangler.next.jsonc`), for trying a version before everybody gets it. It
never touches the public page. It says “Test version” and asks search engines to leave it out, but anyone who knows the
address can open it, so its source is owed too: push the commits of both repositories to their `next` branch first.

```bash
FSW_SOURCE_IS_PUBLIC=1 npm run deploy:next
```

A browser keeps the extracted files for each address apart: the first visit extracts again. Multiplayer needs the relay
to allow this address as well.

## Setting it up, once

Sign in, in `web/`; a browser window asks you to allow it. The first upload then creates the address: Cloudflare
adds the DNS record and the certificate itself, which can take some minutes.

```bash
npx wrangler@4.177.0 login
```

## What the host does

| | |
|---|---|
| Limits | 25 MiB a file and 20,000 files on the free plan; requests for static files are free. `ship.mjs` checks both |
| Headers | `dist/_headers`, written by `ship.mjs`: files named after their contents are cached for good, everything else, `asset-sw.js` too, is asked for again and answered with “unchanged” |
| Cross-origin isolation | Not needed: the .NET runtimes use no threads |
| Missing files | `404.html` with status 404 |

## Multiplayer

The relay turns web pages away unless it was started with their address. The one at `mp.fluffysim.net` needs
`--allow-origin https://play.fluffysim.net` added to its command (exactly so, without a slash at the end) and a restart,
which ends the sessions running on it. The option exists since FluffySim 4.0.6.0. Until then the page says that the relay
didn't let it in. Everybody in a session also needs the same FluffySim release as the one compiled into the page.

## Test after a deployment: the extractor

On a computer with the game installed. Note the browser and PASS or FAIL for each.

1. Open https://play.fluffysim.net. **PASS:** “This needs your own FINAL FANTASY XIV files” with two menus, Instance and Mechanic.
2. Leave **Futures Rewritten** and Crystallize Time chosen. Press **Choose the game folder, extract and start** and pick the
   `game` folder inside the FINAL FANTASY XIV folder. If the browser speaks of “uploading”, allow it: nothing leaves the computer.
   **PASS:** a bar moves and the time left counts down, in all about 3 minutes and 350 MB.
3. **PASS:** the fight then starts by itself, with arena, bosses, party and icons all there.
4. Watch for a minute. **PASS:** effects show, and music and sounds play.
5. Reload the page. **PASS:** it goes straight to the simulator, with no folder asked for.
6. Under **Menu**, choose a **Dancing Mad** mechanic and press **Start**. **PASS:** it asks to extract only what is missing, then starts.
7. Close the tab in the middle of another extraction, open the page again and start the same fight. **PASS:** it goes on where it stopped.

On a FAIL, note the text on the page and the red lines in the browser's console (F12).

**Browsers.** Every desktop browser can hand over a folder for one visit (Chrome, Edge, Vivaldi, Brave, Opera, Firefox,
Safari). Only Chrome, Edge and their relatives may remember it, and not where the launcher usually puts the game
(`Program Files`, `~/.local/share`, macOS's Library): there they say that the folder “contains system files”, whatever is in it.
`web/src/places.ts` holds the paths the page shows; they come from the launchers' own source code. Only Chromium has been tried. Phones and tablets have no game to pick.
