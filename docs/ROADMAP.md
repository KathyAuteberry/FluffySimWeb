# Status and roadmap

## Works today (FRU Crystallize Time)

The other fights: [FIGHTS.md](FIGHTS.md).

| Area | State |
|---|---|
| Simulation | FluffySim's own `Game`/`ScenarioSession` in WebAssembly; Mana strat clears with autopilot (seed 7, Succeeded at t≈80.6) |
| Player | Any seat, drawn with that seat's job model; Standard or Legacy movement at 6 y/s; autopilot, pause, restart, seeds from an on-screen bar; anti-knockback (Arm's Length/Surecast), Rampart and the tank 40% cooldown on 1–3, resolved as FluffySim's UserActions does |
| Frame rate | Crystallize Time's heaviest 33 s at 2580×1080 on the dev machine: 8.3 ms a frame typically, 1% above 15.1 ms (34 and 55 ms before the December 2026 work); with FFXIV running too, 9.2 and 15.4 ms, 0.5% of frames over the 16.6 ms that 60 fps allows. The fight is prepared while the page loads (about 15 s, 1.3 GB of memory); the first play then has 16 of 990 frames over that, the longest 29 ms. About 350 draw calls; the graphics card needs 3 ms. `tools/bench` measures it |
| Asset dump | `tools/Dump` runs all 141 catalog scenarios headless (every strat clears) and lists the assets each one uses |
| Arena | Real FRU geometry and textures from the territory's LGB/SGB layout. Shared groups follow the content director's map-effect slots (`ContentDirectorManagedSG` maps slot → layout instance), and each slot state shows the pieces a retail capture recorded for it (the P4 floor variant, one model per hourglass state); layers and single objects follow the sim's layer holds and the weather (each layer's `.obsb` names the weathers that show its objects); a stand-in edge glow at the sim's boundary |
| Bosses and NPCs | Usurper, Oracle, Gaia, drachen and the rest as skinned models with idle/death animations, the cast loop each cast bar names and each action's release animation |
| Party | Female Miqo'te (c0801, with tail) per job in the job's top-level gear, weapon in hand; idle, run, knockback, jump and death animations, and the buttons' own actions |
| Limit breaks | Every job's, with effects, sounds and motions (`limit/<action>` items), only for the 18 fights that give a gauge; the dump notes the bars each one fills. The other buttons' effects come with every fight without a third bar, so that no fight grows by more than about 25 MB for them: a third bar's limit breaks alone are about 60 MB, and Death of the Heavens leaves out tanks' personal ones |
| Telegraphs | Omens from the Action sheet's cast type and omen path (circle, cone, rect, donut, cross, charge) |
| HUD | Party list with HP and real status icons, an enemy list with each boss's cast, a target bar, own statuses, banner, event log; a glowing red ring under the target |
| Packets | The full multiplayer `GamePacket` stream reaches the page (seat ids resolved to party members); tethers, lock-ons, party signs (game icons, JP role labels) and map effects drawn from it |
| Music | The phase's BGM, converted by FluffySim's own `ScdOgg`, following the sim's BGM calls and looping between the file's own marks; volume in the menu |
| Sound | The sounds that action, cast and effect timelines name (SCD, extracted by `Sounds.cs`), placed where they happen and played through Web Audio; volume in the menu |
| Waymarks | Placed by the scenario, drawn with the game's waymark effects (letters face the camera, rising squares) |
| Action effects | Each action's cast glow (ActionCastVFX) and the VFX entries of its cast, release and hit timelines (TMB C012), read by `tools/Extract/Tmb.cs` for the bosses' skeletons |
| Started animations | Timelines a scenario starts by itself (actor control 0x197) play their effects, and their fades hide and show the actor (`vfx/played.json`, from the dump's timeline ids) |
| Event objects | `tools/Extract/EObjs.cs` writes the effects each event object's shared group places (`eobj.json`); objects without a shared group, such as the entrance barrier, draw nothing |

## Known gaps and UNVERIFIED choices

- **Arena shading.** Materials carry their shader and colour constants (g_DiffuseColor,
  g_EmissiveColor, lightshaft's tint and scrolls); a light shaft's second texture is exported as
  the emissive texture and masks its first, scrolling (UNVERIFIED). The arena draws in its own
  pass, lit by the layout's spotlights over it (`lights.json`; game intensity × 0.4, cone as
  half-angle, no falloff, all UNVERIFIED) and a faint fill, so characters keep their own lights.
  Lightshaft pieces are additive, unlit, drawn at their file's own colour and fade by their
  vertices' opacity; bg.shpk's emissive colour is drawn only through a mask (without one the CT
  floor came out teal). P4 has a teal fill instead. Tuned by eye against retail
  screenshots: the CT floor's colour between the lines now measures within a few levels of
  retail. Point lights aren't used. The per-weather environment (`genv_*.envb`, `tools/Extract/Env.cs`)
  gives sun, ambient light, fog and the sky's picture (`weather.json`, `web/src/sky.ts`); its clouds,
  bloom and particles aren't read, and the strengths are matched by eye to pictures of FRU and DMU. The rings, clock faces and debris that shared groups
  keep turning or floating do so (`motions.json`). Scenery reaches 130 m
  from the arena centre. Layout effects are exported and play while their layer or map-effect
  group shows; the ones CT's layer holds are short bursts, likely started by the layout's own
  timelines, which the page doesn't run. The territory's `vfx.lgb` effects play always: one draws
  the rim's chain with its crystal shards and the eight shurikens, from a model emitter's own
  emit points. Vite lists `public/` at start-up: restart it after an extraction adds files, or
  new textures come back as the HTML page.
- **VFX.** `web/src/vfx.ts` plays AVFX files (`tools/Extract/Vfx.cs` turns them into JSON and PNG):
  tethers, effects attached to characters, status loops, head markers and VFX-sheet ground
  effects. Frame rate (30), blend modes, billboarding, edge modes, quad size and curve
  interpolation are UNVERIFIED readings of the format; texture palettes are ignored. `vfx.html?path=…&only=…` views one
  effect. Waymarks and omens play the game's effects (`?waymarkicons`, `?omenshapes` bring back
  the stand-ins). Quad size (1.5 m a unit), decal-ring scale (/60), omen mask shading and the
  texture-coordinate conventions are UNVERIFIED, tuned against game screenshots. Particles and
  emitters apply their rotation order (`RoOT`/`ROT`, read as the order the axes apply in), quads
  their rotation base (`RBDT` 0/1/2: face X/Y/Z), and curves their axis-connect type (`ACT`, filling
  only axes without a curve of their own); all UNVERIFIED, and the transform order (`CCOT`) is
  still ignored. The Fragment of Fate and other layout VFX,
  and the arena wall are still stand-ins.
- **Tether colours** (133 purple, 134 yellow) are UNVERIFIED guesses.
- **Donut inner radius** comes from the omen path and is UNVERIFIED.
- **Map-effect pieces** come from the shared groups' own timelines. 154 of 156 states agree with a retail
  capture (`tools/mapstates.py` reads one, for checking).
- **Materials.** Base colour and glow: no normal maps or dye, and what armour reflects only as an even share of its
  specular colour (UNVERIFIED). Skin, hair and eyes
  take the character creator's swatch colour from `human.cmp` (skin and iris textures multiplied,
  hair by its mask's strand shading, opacity from the normal map's alpha), not what the shaders
  compute from the colour parameters; highlights aren't drawn. Face paint is hidden, and the
  eye-socket occlusion darkens by its alpha at 0.6 (UNVERIFIED). Characters are lit by a warm
  fill, a sun and a light that follows the camera, tuned by eye (UNVERIFIED).
- **Humans.** Physics bones (skirts, capes, tail) stay in bind pose; gear with no
  Miqo'te model borrows the nearest ancestor race's (c0201, then c0101), deformed by human.pbd;
  gear attributes that hide overlapped body parts aren't applied.
- **Animation.** Party members have no death clip, no jump and no action animations (the bots use no actions).
- **Sheets** come from FluffySim's pinned xivapi download, not the local install.
- **Sound effects.** Only a sound file's first entry is extracted, and six files with an unknown codec are skipped. Loudness against the music is by ear of the numbers, not compared with the game (UNVERIFIED).
- **Movement feel.** Standard's backpedal speed (40% of run) and keyboard turn rate (180°/s) are
  UNVERIFIED; Standard's optional camera snap-behind isn't modelled; the camera can't be turned
  from the keyboard yet.
- **Render cost.** The processor hands over the draws; the graphics card is idle most of the frame
  (about 3 ms at 2580×1080). A character is one draw (`models.ts` `joinPieces`), the arena's fixed
  pieces one per material (`scene.ts` `joinPieces`), and particles of a kind are drawn together
  wherever that cannot change the picture (`batch.ts`). What is left: about 90 arena draws for
  pieces map effects switch, and now and then the browser's own memory clean-up (5–15 ms).
- **Sim cost.** The .NET sim runs interpreted. Ahead-of-time compilation needs the `wasm-tools`
  workload (`sudo dotnet workload install wasm-tools`, then `RunAOTCompilation` in
  `FluffySim.Web.Sim.csproj`); untried. The sim runs in a worker, off the drawing
  thread (`?simpage` keeps it in the page): played against the clock at 60 frames a second, about
  900 of 4,700 frames came too late with the sim in the page and 10 to 14 with the worker
  (`tools/bench/pace.mjs`). A key press shows one frame later. How it feels to play was not tested by hand.
- **Dump coverage.** It records what the sim tells the client. What the client derives on its own
  (an action's animation timeline and its VFX, a status's loop VFX, ModelChara files) has to be
  resolved from sheets by the extractor; only BNpc models, party jobs, the arena and icons are so far.
- **Actions.** Only anti-knockback, Rampart and the 40% cooldown; no sprint, LB or job actions.

## Assets from the player's own install

A built page has no game files at all (`web/ship.mjs`) and never asks the server for any. It lists every
fight; starting one whose files this browser lacks asks to make just those out of the visitor's own game
(`tools/ExtractWeb`, the same extractor code built for .NET WebAssembly). "Fights in this browser…" in the
menu adds or deletes several.

- **Items.** The extractor makes one thing at a time (`Items.cs`): an arena, a boss, an effect, a texture, a
  sound, or one of the parts all fights share (sheets, icons, action tables). An item always comes out the
  same, whichever fight asked: a boss carries the animations of every fight it is in. So fights share items.
- **The list.** `tools/extract.sh ""` writes `web/public/data/needs.json`: for each fight its items, and for each
  item its size and a fingerprint of the files the reference extraction made. No version number is kept by
  hand: whatever changes a file changes its fingerprint, and nothing else does. `ship.mjs` refuses a list
  older than the extractor's source, a visitors' extractor older than that source, or one for other fights.
- **Checking the lists.** The extractor prints what a fight names and the game doesn't have.
  `tools/bench/tour.mjs` plays fights and prints each file the page asked for that is not in the fight's list.
- **What a browser holds** is in IndexedDB (`store.ts`): a record per item, written once all its files are in
  Cache Storage (`fluffysim-files`), with the list's fingerprint, the list's code and the game version. An item
  without a record doesn't count, so an extraction cut short goes on where it stopped.
- **Comparing** (`plan.ts`, tested by `plan.test.mjs`): no record, or another fingerprint from other code, has to
  be made before the fight starts. Another fingerprint from the same code means only the game was patched:
  the page offers new files, and the old ones still work. The same when the visitor's own game is newer than
  the files, which the page knows only while it can read the folder. When extractor and game change together,
  the two can't be told apart and the changed files are asked for.
- **A fight in progress** holds a lock (`fluffysim-run`) in every tab. Replacing or deleting files waits for it.
- **The folder.** Every desktop browser can hand over a folder for one visit. Chrome and Edge can remember it
  (File System Access), but refuse anything under Program Files, `~/.local/share` and macOS's Library, where
  the game usually is. So the ordinary picker comes first and remembering is an extra. Firefox and Safari
  have no such feature.
- **Locked files.** Some files are in the install without their first 64 bytes, which the server sends on
  entering the duty. `Locked.cs` has the five that Dancing Mad's last Kefka needs, and joins them with the
  visitor's files in memory. zlib's checksum decides whether they fit.
- After a patch that adds effects, visitors get them only once the list is made again from that version.

The sqpack files are read through a read-only Emscripten file system backed by `FileReaderSync` slices, so
no archive is loaded whole. `public/asset-sw.js` serves the results as `/assets/…`; where no service worker
runs, `web/src/assets.ts` reads the cache directly. Build the browser's extractor with
`tools/sync-extract.sh`. The .NET runtime must be created at the worker's top level: created inside a
message handler it never finishes starting.

The build also ships the dump (`data/dump`): ids, a start position and stand-in party looks, no game text. The
dump plays each fight with 41 seeds, because one seed missed things in 57 of the 141, and each seed puts the player
in another seat, because one seat missed things in 36. Another 56 runs per strategy add the player's mistakes (`--slip`: the
autopilot stops at a random moment; the last eight found nothing new), and 16 run at other frame rates. Which pieces each map
effect shows comes from the install (`MapStates.cs`): the state bit picks one of the shared group's timelines,
whose C104 entries show and hide pieces. The effects a change starts, and how long it fades, come from the same
timelines (`mapplays.json`).

## Next steps

1. **Read a capture.** Parse `/fluffysim dump` and `record` files; replace `arenas.ts` with the
   active layers and instance states the arena snapshots show.
2. **VFX.** Layout VFX (hourglasses) from the SGBs; check the runtime's guesses against the game
   side by side.
   **Fragment of Fate:** BNpcBase 9020 has no model (ModelChara 480 is type 0), so its crystal is an
   effect still to find; the figures inside (17844) are built, as people from their sheet rows.
3. **Animations.** SGB timelines for map-effect states.
4. **Appearance from packets.** NPC spawn packets already carry `NpcAppearance` (customize +
   equipment). Build humans in the page from per-part GLBs keyed by race/slot/model, so a real
   player's look can be drawn instead of the job stand-in.
5. **Audio.** The other entries of a sound file; the player's own actions.

## Web ↔ game multiplayer

It works, in both directions the plugin knows: the page hosts, or joins as a guest. On 2026-12-27 a
page joined a real in-game host for the first time, through a relay on the same computer
(`--allow-origin http://localhost:5173`).

- **Transport.** FluffySim's relay accepts browsers from the origins it is given
  (`--allow-origin <origin>`, repeatable). The page connects with
  `new WebSocket(url, ["anomech.<protocol version>", "anomech-secret.<64 hex>", "anomech-token.<token as UTF-8 hex>"])`
  and the relay picks `anomech.<version>`.
- **Compression.** In-game senders Brotli-compress; the page inflates those frames in `relay.ts`
  (`brotli-dec-wasm`, capped like `RelayWire.Decode`) and sends plain JSON itself.
- **Guest.** The page applies the host's packets over its own sim (`PeerNatives`, FluffySim's own
  code) and sends its pose, as the plugin does. A guest's Autopilot works where FluffySim lets the
  host steer it (`IMultiplayerReplayable`); elsewhere the host is told to have it switched off.
- **Lobby.** `lobby.ts`: the seats with who sits where, taken by a click. The menu goes away as soon as
  the host starts, and a host moving to another duty takes its guests along.

Still open:

- **The public relay.** The page offers `mp.fluffysim.net`, which turns web pages away until its
  owner allows the page's final address. The page says so when it happens: a browser hides why a
  connection failed, so it asks the relay's `/info` whether the relay is there at all.
- **Versions.** The page can't tell its FluffySim build from the host's (no checksum in the
  browser, which counts as a match), so two different builds may play together and drift apart.
- **Scripted clients.** An allowed origin only stops other web pages. A stronger scheme is still to be
  designed; any non-browser client can already connect as the plugin does.
- **Not tried yet.** A page hosting for players in game, and more than two players.

## In-game captures

FluffySim has two capture commands for this project (see FluffySim `docs/handover/tools.md`):
`/fluffysim dump <scenario>` runs a scenario with bots in an inn and records what the client
showed, and `/fluffysim record start|stop` records anything, such as a Duty Recorder replay of the
real fight. Both list every game file the client loaded, which is what `tools/Extract` should
read for VFX, timelines and sounds, and the resolved casts, effects, statuses and tethers to
check the sim against. A reader for these files in `tools/` is the next step once a first
capture exists.

## In-game UI

Built: a hotbar per job with only what the sim acts on (`HotbarActions.cs`), keys bound by hovering
and saved in the browser (`keys.ts`, `keybind.ts`), and Learn Mode for the scenarios that support it
(`SimHost.Learn.cs`, `learn.ts`, `learn-ground.ts`): the hints, circles, stops and slow motion are
FluffySim's own, the page only draws them.

Still a plan: an optional "upload your CHARA folder" step that reads the player's own layout (hotbar
contents, HUD positions, keybinds) from the client's `HOTBAR.DAT`/`ADDON.DAT`/`KEYBIND.DAT`, parsed
in the page, never uploaded anywhere.
