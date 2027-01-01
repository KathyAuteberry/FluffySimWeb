# FluffySimWeb

FluffySim running in a browser. The page runs FluffySim's own simulation, compiled unchanged
to WebAssembly, and draws it with WebGL using models, textures, arenas and icons pulled from
your own FFXIV install.

The first scenario is **FRU › Crystallize Time** (the FluffySim Native one, Mana strategy).

## How it works

```
 FluffySim sources (../FluffySim, untouched)
        │  linked by sim/FluffySim.Web.Sim.csproj
        ▼
 .NET 10 browser-wasm ──[JSExport]──► web/ (Vite + TypeScript + three.js)
   FakeGame as the "client"            Snapshot JSON every frame: actors, casts,
   PacketRecorder over Natives         statuses, omens, VFX, tethers, waymarks
   Game / ScenarioSession              + the GamePacket stream multiplayer peers get
        ▲
 tools/Dump (same sources, native .NET) ──► web/public/data/dump: per scenario, every asset id
   runs each scenario headless with bots     and path its packet stream names
        │
        ▼
 tools/Extract (C#, Lumina) ──► web/public/assets: arena.glb, bnpc/*.glb, humans/*.glb, icons
   reads your sqpack                    (skinned and animated glTF)
```

- **Sim.** `sim/FluffySim.Web.Sim` compiles `../FluffySim/AnoMech/**` and the relay library as
  they are, against the Dalamud reference assemblies. The game is replaced by FluffySim's own
  headless test fakes (`FakeGame`), the same ones `ScenarioCatalogTests` uses. Nothing in
  FluffySim is changed or forked: a FluffySim update is a rebuild.
- **Page.** Everything runs in the browser tab: the sim is .NET compiled to WebAssembly, not a
  server or the plugin. `web/` calls `Frame(dt, move, facing)` once per animation frame and draws
  the result; the page holds no sim state. Player input walks the local seat with either of
  FFXIV's movement types, Standard (character-based) or Legacy (camera-based). F3 shows the frame
  rate and what each stage costs.
- **Packets.** FluffySim's multiplayer `PacketRecorder` is installed over the fakes, so the page
  receives exactly the `GamePacket` stream an in-game peer receives. Tethers and lock-on markers
  are already drawn from it. That is also the way web↔game multiplayer will run (see roadmap).
- **Dump.** `tools/Dump` compiles the same sources natively and runs every catalog scenario with
  bots in all seats (all 134 scenarios, every strat, in about 15 seconds). It records the packet
  stream and harvests the ids and paths in it: BNpcBase, actions, statuses, tethers, lock-ons,
  party signs, VFX, map effects, BGM, territory and party jobs. `tools/Extract dump` turns that
  list into the files to extract, so a new scenario needs no hand-written asset list.
- **Settings.** `sim/SettingsStandIn.cs` takes ImGui's place for FluffySim's settings windows, which compile
  unchanged: it writes down each control they draw, and `web/src/settings.ts` shows them as a form. Changing one draws
  the window again with that control answering. After a FluffySim update, `FluffySim.Dump --settings` opens every
  scenario's window, sets each control to each value and resets it; `--list` prints the forms.
- **Assets.** `tools/Extract` reads the game install with Lumina and writes glTF. It has its
  own MDL reader (Lumina's fails on current character models), a Havok tagfile reader with a
  spline-compressed animation decoder for skeletons and animations, colour-table baking for gear,
  and LGB/SGB layout export for arenas.

## Setup

Needs the .NET 10 SDK with the `wasm-tools` workload, Node 22+, a FluffySim checkout at
`../FluffySim`, Dalamud's dev hooks (for reference assemblies) and an FFXIV install.

```bash
dotnet workload install wasm-tools
```

```bash
tools/sync-sim.sh
```

```bash
tools/extract.sh
```

```bash
cd web && npm install && npm run dev
```

Open http://localhost:5173. `?autostart=1&autopilot=1&seed=7` starts straight into a run with a
bot in your seat; `&perf=1` opens the frame-rate readout and `&movement=legacy` picks the
movement type (also in the menu, remembered). Space pause, Enter restart, Esc menu, F3 frame rate.

Links select a fight without starting it (`web/src/links.ts`; the menu's “Copy link” writes them):
`?scenario=futures-rewritten-p4-crystallize-time&strat=mana&seat=D1&seed=7&set=<setting>.<value>~…`. A fight's full id and
a strategy or `role` by number work too.

- `sync-sim.sh` builds the WebAssembly sim into `web/public/_framework`: a Debug configuration
  (never Release), optimized and with the wasm debugger off, which makes it about 7× faster.
- `extract.sh [filter]` dumps the scenarios matching the filter (FRU Crystallize Time by default,
  `""` for all, about half an hour) and extracts what they use, game sheets included, into `web/public/assets`. The FRU arena alone is ~80 MB.
- `texts.sh` plays the fights of the public version and collects everything FluffySim says in them.
  `npm test` then lists what has no Japanese. Run it after FluffySim's texts have changed.

The page speaks English and Japanese. Its own texts are in `web/src/ja.ts`, FluffySim's in `web/src/ja-sim.ts`,
where `[Name]` stands for a name of the game's: those come from the visitor's files and are never written out.

Paths: `FFXIV_SQPACK` overrides the game folder, `FLUFFYSIM_DIR` the FluffySim checkout.

## Game data

Everything `tools/Extract` writes is Square Enix's property. It's gitignored and must never be
committed, published or bundled. One exception, made by the owner: `tools/Extract/Locked.cs` holds the
first 64 bytes of five files of Dancing Mad's last Kefka, which the game's server sends on entering the duty.
The simulator carries FluffySim's own list of 220 such records because it is unchanged FluffySim; the page doesn't use them.

- **Development** (`npm run dev`) serves those files straight from `web/public`, to this computer
  only: it refuses to start with `--host`.
- **A build** (`npm run build`) has none of them. `web/ship.mjs` names what may go in, checks every
  file by content, and deletes the build if it finds game data (the only pictures of the game are the
  screenshots listed in `public/progress/gallery.json`); `vite preview` checks again before it
  serves. `npm test` checks the check. The page then makes each fight's files from the visitor's own game
  when they first start it, and keeps them in their browser. A build needs a full `tools/extract.sh ""`
  and `tools/sync-extract.sh` first, for the list of what each fight needs. See [docs/DEMO.md](docs/DEMO.md).

See [docs/ROADMAP.md](docs/ROADMAP.md) for status, known gaps and next steps.

## Licence and source

FluffySim Web is free software under the [GNU Affero General Public License](LICENSE), version 3 or
later. The page contains [FluffySim](https://github.com/KathyAuteberry/FluffySim) compiled, which builds
on **[AnoMech by Anomek and contributors](https://github.com/anomek/AnoMech)**, with work from
[Evernow's fork](https://github.com/Evernow/AnoMech) and [AsuMech](https://github.com/Asunnya/AsuMech):
see FluffySim's own credits. What else a copy is made of, and under which licences, is in
[web/licenses.txt](web/licenses.txt), which every build serves. FINAL FANTASY XIV © SQUARE ENIX CO.,
LTD. This project is not affiliated with Square Enix, and holds none of its files.

The AGPL gives everyone who uses a served copy the right to its source, including that of the
FluffySim commit compiled into it. The page links both under "Source code", each at the commit that was
built: `tools/sync-sim.sh` and `tools/sync-extract.sh` record FluffySim's, the build takes this
repository's own. The addresses are in `web/src/source.ts`.

`npm run build` refuses while this repository is private (once it is public, say so with
`FSW_SOURCE_IS_PUBLIC=1 npm run build`), while either checkout had uncommitted changes, and while a
commit isn't on a branch or tag of its GitHub repository. `npm run build:local` builds a copy to test on this
computer.

The build is made for Cloudflare's free static hosting: it stays under 25 MiB a file and 20,000 files,
which `ship.mjs` checks, has a `404.html` so that a missing file is not answered with the page, and brings its
own `_headers`. [docs/DEPLOY.md](docs/DEPLOY.md) says how it gets there, what the relay needs and what to test.

## What a built copy offers

FluffySim Native scenarios of the duties named in `web/src/offer.ts`, for now Futures Rewritten,
Dancing Mad, Dragonsong's Reprise and The Omega Protocol. `npm run dev` keeps every fight.

## Development progress gallery

`web/public/progress/` is a page of screenshots from development, linked from the development server's
menu; a build leaves it out. To add
shots, put them in `shots/` as WebP (named `<date>-<n>.webp`) and add them to `gallery.json`, which
lists chapters in order, each with its shots (`file`, ISO `time`, one-sentence `caption`).
