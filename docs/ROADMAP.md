# Status and roadmap

## Works today (FRU Crystallize Time)

| Area | State |
|---|---|
| Simulation | FluffySim's own `Game`/`ScenarioSession` in WebAssembly; Mana strat clears with autopilot (seed 7, Succeeded at t≈80.6) |
| Player | Any seat; Standard (character-based) or Legacy (camera-based) movement at 6 y/s; autopilot toggle, pause, restart, seeds |
| Frame rate | 90–170 fps on the dev machine through the whole run: sim step ~1–2 ms (FluffySim's own tick ~0.4 ms), render ~4–7 ms at ~230 draw calls and ~600k triangles |
| Asset dump | `tools/Dump` runs all 134 catalog scenarios headless (every strat clears) and lists the assets each one uses |
| Arena | Real FRU geometry and textures from the territory's LGB/SGB layout, per-phase layers hidden |
| Bosses and NPCs | Usurper, Oracle, Gaia, drachen and the rest as skinned models with idle/death animations |
| Party | Hyur per job in the job's top-level gear, idle and run animations |
| Telegraphs | Omens from the Action sheet's cast type and omen path (circle, cone, rect, donut, cross, charge) |
| HUD | Party list with HP and real status icons, boss cast bars, own statuses, banner, event log |
| Packets | The full multiplayer `GamePacket` stream reaches the page; tethers and lock-ons drawn from it |
| Waymarks | Placed by the scenario |

## Known gaps and UNVERIFIED choices

- **VFX.** No AVFX rendering. Omens are drawn as flat shapes, not the game's omen textures;
  hourglasses and fate fragments show as placeholder crystals.
- **Tether colours** (133 purple, 134 yellow) are UNVERIFIED guesses.
- **Donut inner radius** comes from the omen path and is UNVERIFIED.
- **P4 arena layers** (which LGB layers are hidden) are UNVERIFIED; the snowy floor may belong
  to another phase, and some floor decals render dark (blend modes not modelled).
- **Materials.** Base colour only: no normal maps, specular, emissive, dye or skin/hair colour
  from `Customize`. Hair is a flat brown.
- **Humans.** Weapons missing; physics bones (skirts, capes) stay in bind pose; races other than
  Hyur Midlander not exported; c0201 falls back to c0101 models where gear has no female model.
- **Animation.** Only resident idle/run/death clips; no cast, attack or emote animations, no
  knockback or jump motion.
- **Sheets** come from FluffySim's pinned xivapi download, not the local install.
- **Sound and BGM** not played.
- **Movement feel.** Standard's backpedal speed (40% of run) and keyboard turn rate (180°/s) are
  UNVERIFIED; Standard's optional camera snap-behind isn't modelled; the camera can't be turned
  from the keyboard yet.
- **Render cost.** Each mesh is its own draw call; the arena could be merged per material if
  weaker machines fall short of 60 fps.
- **Dump coverage.** It records what the sim tells the client. What the client derives on its own
  (an action's animation timeline and its VFX, a status's loop VFX, ModelChara files) has to be
  resolved from sheets by the extractor; only BNpc models, party jobs, the arena and icons are so far.
- **Hotbars and actions.** The player can only move. FluffySim's local actions (sprint, knockback
  immunity, …) aren't wired up yet.

## Next steps

1. **Player actions.** Wire FluffySim's `UserActions` (sprint, Arm's Length/Surecast, LB) to keys,
   so the page plays like the plugin.
2. **VFX.** Parse AVFX/omen textures for the omens first (the most learning-relevant visuals),
   then the hourglass/fragment layout objects and tether VFX.
3. **Animations.** Export the action PAPs (cast loops, attacks) and play them from the cast and
   effect packets; move the run speed and facing from movement packets.
4. **Appearance from packets.** NPC spawn packets already carry `NpcAppearance` (customize +
   equipment). Build humans in the page from per-part GLBs keyed by race/slot/model, so a real
   player's look can be drawn instead of the job stand-in.
5. **Sheets from the install.** Let `tools/Extract` write the sheets the sim reads, dropping the
   xivapi dependency.
6. **Audio.** BGM and SE from the install through Web Audio.

## Web ↔ game multiplayer

The page already speaks the multiplayer wire format: it receives the same `GamePacket` stream an
in-game peer applies. Two pieces are missing:

- **Browser transport.** Done in FluffySim's relay (`feat(relay): accept browser connections
  from allow-listed origins`, integrated locally, not yet released or deployed). The relay host
  takes `--allow-origin <origin>` (repeatable); a page at an allowed origin connects with
  `new WebSocket(url, ["anomech.<protocol version>", "anomech-secret.<64 hex>", "anomech-token.<token as UTF-8 hex>"])`
  and the relay picks `anomech.<version>`. Checked from this page against a local relay: it
  hosted a room and got the greeting. A stronger scheme against arbitrary scripted clients is
  still to be designed; any non-browser client can already connect as the plugin does.
- **Peer mode in the page.** As a peer the page skips its own sim and applies received packets
  (the `PeerNatives` path), sending its own pose each tick. As host it runs the sim and
  broadcasts, as the plugin does.

## In-game captures

FluffySim has two capture commands for this project (see FluffySim `docs/handover/tools.md`):
`/fluffysim dump <scenario>` runs a scenario with bots in an inn and records what the client
showed, and `/fluffysim record start|stop` records anything, such as a Duty Recorder replay of the
real fight. Both list every game file the client loaded, which is what `tools/Extract` should
read for VFX, timelines and sounds, and the resolved casts, effects, statuses and tethers to
check the sim against. A reader for these files in `tools/` is the next step once a first
capture exists.

## In-game UI

Hotbars, HUD layout and keybinds are the player's own customization. Plan: an optional
"upload your CHARA folder" step that reads the barebones layout (hotbar contents, HUD positions,
keybinds) from the client's `HOTBAR.DAT`/`ADDON.DAT`/`KEYBIND.DAT`, parsed in the page, never
uploaded anywhere. Until then the page uses its own simple HUD.
