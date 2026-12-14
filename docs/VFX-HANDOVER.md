# Handover: matching effects to the game

Paste the prompt below into a new session started in this repository.

---

FluffySimWeb (this repository, jj) runs the unchanged FluffySim sim in .NET wasm and draws it
with three.js from assets our own extractor (`tools/Extract`) pulls from the game. The scenario
is FRU P4 Crystallize Time. The effect renderer is `web/src/vfx.ts` (AVFX particles), placed by
`web/src/effects.ts` (casts, releases, tethers, status loops, event objects).

**Goal:** make each effect match the game in shape, size, colour and intensity, frame by frame,
against a reference recording.

**Reference.** The owner will record the same fight twice from the same camera:
1. in game, with the FluffySim Dalamud plugin, which plays the real game effects;
2. in this web build, at `?autostart&autopilot&seed=<N>` with the same seed.

The recordings sit in a folder the owner names. Extract frames with
`ffmpeg -i <video> -vf fps=2 <scratch>/frames/%04d.png`, pair them by sim time (the web build
shows `t=` top right; line the two up on the Crystallize Time cast bar), and compare pair by
pair. Every difference gets traced to one effect and one particle before anything changes.

**Tools in the page:**
- `__fsw.view.effects` (`.live` map of running effects, `.vfx` the VfxSystem with `oneShot`, `spawn`)
- `__fsw.last` (snapshot: `t`, `actors`, `eobjs`, `tethers`)
- `button[title^="Pause"]` pauses
- the viewer `web/vfx.html?path=<avfx>&only=i,j` plays one effect, only the listed particles

Hooking `vfx.oneShot` and `vfx.spawn` and logging `__fsw.last.t` gives which effect starts when.
A scratch Python dump of an effect's particles (kind `PrVT`, draw mode `RMT`, textures and
combine flags `TCCT`/`TCAT`, `Data`) reads `web/public/assets/vfx/**/<name>.json`.

**Effect timeline of a seed 1 autopilot run:**

| t (s) | effect | source |
|---|---|---|
| 11.8 | `d1049_stlp_b0k1` | clock status above each player |
| 15.1 | `chn_d1049_quick01k1`, `chn_d1049_slow01k1` | Quicken/Slow tethers with clocks |
| 17.0 | `k5fa_b_g01_c0a1` | fragment of fate's blast, hits all 8 |
| 20.8 | `n4gc_b_g16c0k1`, `n4gc_b_g15c0k1` | |
| 23.0, 28.5, 33.5 | `n4gc_b_g14c0k1` | Maelstrom at the hourglasses |
| 24.8, 25.7, 30.2 | `n4gw_b_g15_c0v` | dragon head catches |
| 25.9 | `n4gc_b_g12t0k1`, `m0103sp_02t*m`, `n4gc_b_g22_c0k1` | |
| 29.2 | `m0640_returnmark_c0v` | Return marker |
| 32.3+ | `n4gw_b_g14_c0v` | rising water |

**Known gaps:**
- Unread or guessed fields, each marked UNVERIFIED in `vfx.ts`:
  - texture combine types `TCCT`/`TCAT`: every texture multiplies; a "max" reading turns the
    status clocks into squares, since `uv_cryst_128h` alpha never drops below 16/255
  - distortion textures (`TD`): the Crystallize Time release ring (`d1049sp08c0k1` particle
    20) is a broad faint band where the game shows a thin white line; its TD runs on UV set 1
  - fresnel `FrC` read as an exponent
  - a powder's simple-animation sprites ignore the particle scale, which spreads their area
  - binder carry-over (`COF`)
- No bloom: the game's additive effects glow past white, ours clamp. Tethers read dimmer than in
  game. Turning off tone mapping alone made no visible difference.
- Quicken/Slow clock hands (particles 5, 6, 8) are small and dim compared with the game.
- Over the LAN (`http://<host>:4173`, an insecure origin) icons failed to load. Check
  `isSecureContext`-dependent code first. The black dome seen there at about t=11.7 is
  `d1049sp08c0k1` particle 23, a near-black alpha-blended sphere about 18.6 m across, as the
  file asks. The game camera sits inside it, so it shows as the dark backdrop of the release;
  a camera pulled out past it sees a dome.
- At the Crystallize Time release (t≈12–13) and the fragment of fate's blast (t≈17.3) the game
  blurs the whole screen radially and washes it white; the arena itself smears, so it is a
  screen effect. None of the release timelines' entries (`C010` animation, `C011` fly text,
  `C012` effects, `C063` sound) or the AVFX fields read so far explains it.
- Hourglasses and their orbs render black: their materials (`n4gc_a2_hou00a`, `hou31*`,
  `hou41*`) glow by emissive constants that `shadeAsGame` ignores for `bg.shpk`, and the glb
  carries no mask to say where. A materials job, not an effect one.
- The game's sky (weather TimeStop) moves and changes colour; ours is static.
- Waymark letters in game are thin and flat; ours are thick crystal glyphs (the TC1/TC2 combine).
- Joyless Dragonsong has no extracted effect; the fragment of fate needs a human model builder.

**Rules:**
- Debug only; jj with Conventional Commits; never push.
- Game assets (`web/public/assets`, `_framework`, `data`, `extract`, `game-dev`) are never
  committed.
- Comments are sparse and mark unobserved readings UNVERIFIED.
- After a visible change, add a WebP shot and one-sentence caption to `web/public/progress/`
  (`gallery.json`, indent 1, trailing newline).
- Rebuild the demo with `cd web && npm run build` (`dist` about 580 MB, no `game-dev`).
