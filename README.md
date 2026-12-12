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
 tools/Extract (C#, Lumina) ──► web/public/assets: arena.glb, bnpc/*.glb, humans/*.glb, icons
   reads your sqpack                    (skinned and animated glTF)
```

- **Sim.** `sim/FluffySim.Web.Sim` compiles `../FluffySim/AnoMech/**` and the relay library as
  they are, against the Dalamud reference assemblies. The game is replaced by FluffySim's own
  headless test fakes (`FakeGame`), the same ones `ScenarioCatalogTests` uses. Nothing in
  FluffySim is changed or forked: a FluffySim update is a rebuild.
- **Page.** `web/` calls `Frame(dt, move, facing)` once per animation frame and draws the result.
  The page holds no sim state. Player input walks the local seat (WASD, camera-relative).
- **Packets.** FluffySim's multiplayer `PacketRecorder` is installed over the fakes, so the page
  receives exactly the `GamePacket` stream an in-game peer receives. Tethers and lock-on markers
  are already drawn from it. That is also the way web↔game multiplayer will run (see roadmap).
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
tools/sync-sheets.sh
```

```bash
tools/sync-sim.sh
```

```bash
tools/extract-fru.sh
```

```bash
cd web && npm install && npm run dev
```

Open http://localhost:5173. `?autostart=1&autopilot=1&seed=7` starts straight into a run with a
bot in your seat. In the page: WASD move, drag to look, wheel zoom, Space pause, Enter restart,
Esc menu.

- `sync-sheets.sh` copies the game sheets the sim reads from FluffySim's pinned test download
  (run FluffySim's Debug tests once first).
- `sync-sim.sh` builds the WebAssembly sim (Debug) into `web/public/_framework`.
- `extract-fru.sh` writes the arena, models and icons into `web/public/assets`. It takes a few
  minutes; the arena alone is ~80 MB.

Paths: `FFXIV_SQPACK` overrides the game folder, `FLUFFYSIM_DIR` the FluffySim checkout.

## Game data

Everything `tools/Extract` writes is Square Enix's property. It's gitignored and must never be
committed, published or bundled. A public build would ask each user to run the extractor
against their own install, or point the page at their game folder.

See [docs/ROADMAP.md](docs/ROADMAP.md) for status, known gaps and next steps.
