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
| 28.8 | `n4g2_b0_g02t0c` | beam down onto the stacked group |
| 29.2 | `m0640_returnmark_c0v` | Return marker |
| 32.3+ | `n4gw_b_g14_c0v` | rising water |

**Known gaps:**
- Unread or guessed fields, each marked UNVERIFIED in `vfx.ts`:
  - texture combine types: a plain model's colour texture with `TCCT` 1 adds (the Quicken
    clock's white hands); on quads and light models it still multiplies, since adding there lit
    whole squares and washed the arena rim white. A mask with `TCAT` 3 leaves alpha alone and
    tints the colour instead (the Spell-in-Waiting marker's rings had vanished under it). Other
    combine types multiply; a "max" reading turns the status clocks into squares
  - distortion textures (`TD`): the Crystallize Time release ring (`d1049sp08c0k1` particle
    20) is a broad faint band where the game shows a thin white line; its TD runs on UV set 1
  - fresnel `FrC` read as an exponent
  - a powder's simple-animation sprites ignore the particle scale, which spreads their area
  - binder carry-over (`COF`)
- No bloom: the game's additive effects glow past white, ours clamp. Tethers read dimmer than in
  game. Turning off tone mapping alone made no visible difference.
- Quicken/Slow clocks: the hands now show as long white needles. The faces are paler and more
  see-through than the game's, and the tether through them is a faint line where the game draws a
  bright wavy white one.
- Spell-in-Waiting marker (`d1049_stlp_b0k1`): shows over each player from about t=14.5, paler
  than the game's orange gear ring.
- Over the LAN (`http://<host>:4173`, an insecure origin) icons failed to load. Check
  `isSecureContext`-dependent code first. The black dome seen there at about t=11.7 is
  `d1049sp08c0k1` particle 23, a near-black alpha-blended sphere about 18.6 m across, as the
  file asks. The game camera sits inside it, so it shows as the dark backdrop of the release;
  a camera pulled out past it sees a dome. The page's camera now stops at the game's 20 m.
- Screen effectors: the radial blur at the big hits (t≈12, 17, 25.9, 30) is the effect files'
  own `Efct` effectors, attached by an emitter's `EfNo` and run with it at its position
  (`vfx.ts`, drawn by `screenfx.ts`). EfVT 7 radial blur, 6 and 9 camera quake, by VFXEditor's
  `EffectorType`; point lights (0) are still not read. Each live blur sends the frame through a
  half-float target and one zoom-blur pass; only the strongest blur draws. UNVERIFIED readings,
  matched by eye: radii in half screen heights, the blur ramping in from the inner to the outer
  radius, curved by gradation; length the share of the way to the centre a streak reaches;
  fade by the camera's distance for both fade base points; an effector lasts its timeline item's
  window. Onsets land within about 0.1 s of the game at t≈12 and 17; at t≈25.9 ours peaks some
  0.4 s before the game's. The white wash that goes with the blurs is still the missing bloom.
- Hourglass glow: `bg.shpk`/`bguvscroll.shpk` materials with an emissive colour glow through
  their `_s` texture's alpha, exported as the glb's emissive map when it covers under a quarter of
  the texture (the floors' masks cover most of theirs and turned them white). The HDR colour is
  scaled to keep its hue. Frames match the game's purple-blue; bodies still lack the game's
  reflections.
- Sky: the space dome (`n4gw_a3_spa01a`, no diffuse, emissive 1) is drawn self-lit, its grey
  clouds tinted by a pulse every 2 s from t≈1.75 through green, cyan, blue, magenta, red and
  yellow, fading between pulses, and dark blue before the first and after t≈63.5. All of it was
  read off the recording.
  The grid lines over the game's sky are missing, and what drives the colour (the weather's
  environment set) is not extracted: the territory has no `.envb` beside its level.
- Exalines: the omen's chevrons come from a child emitter on a model's emit points, which the
  page now runs. Ours sit nearer one edge of the strip than the game's centre row, and the
  game's red-orange edge lines are missing. The Tidal Light wall's `dist_*` texture bends rather
  than masks, so it is no longer read as a mask; the wall still reads brighter than in game.
- Jitter: frame-to-frame flicker measured over the floor and sky follows the camera, which is
  aliasing of fine texture detail; the game hides it with its anti-aliasing.
- Boss casts: a cast with no `_sp_<letter>` clip plays the model's `_show_sp_<letter>` pair (the
  Usurper's letter-a casts). The Oracle (`d1049`) has only an idle clip in the game data, so she
  plays no cast animation.
- The white wash at t≈23–27 was the Maelstrom (`n4gc_b_g14c0k1`), not the dragon heads' pop.
  Its ground glow (particle 4, 25 m) took its emitter's scale of 4; an emitter item's influence
  type (`PICd`, VFXEditor's ParentInfluenceCoordOptions) says it should not, so items of type 0
  or 6, or 1/7 without `ICbS`, now keep only their owner's scale (`vfx.ts`, scale only: rotation
  and position influence are still unread). Its burst (particle 7) is cut by a TC3 mask that
  scrolls off at frame 43; TC3/TC4 are now read, but only as plain multiplies (TCCT 0, TCAT 0):
  read with TCCT 1 the Quicken clocks and the arena rim vanished. Its dark core (particles 8–10,
  colour 0.024 with TCCT 1, VFXEditor's Add) came out grey from the added texture; a model's
  TCCT 1 is now drawn as colour × (1 + texture), which keeps the Quicken clock hands overbright
  and the core black (UNVERIFIED beyond those two). The burst, core and flash (emitter 1, count 0 at frame 0, 1 at 30, 0 at 40 of its own age,
  started at frame 30) came 1 s after the game's, which bursts with its radial blur at t≈24.05
  and flashes at t≈25.35; the Maelstrom at 28.5 likewise bursts at 29.5. A create count now
  reads a segment's type from its later key (VFXEditor's rule) and a step key's value from just
  after the key before it, so the burst lands at frame 31 (UNVERIFIED beyond the Maelstrom and
  the Oracle's cast, whose white burst moved to t≈11.7 against the game's 11.57). Read on the
  timeline's frame instead, the Oracle's cast loses that burst (emitter 3, counts at 5–13,
  started at 17); started with their timeline, emitters burst before the game's. Other curves
  still hold a step key's value, and `Curve.sample` takes a segment's type from its earlier key
  and draws spline as linear. Under this rule two emitters outside this fight emit only once
  or not at all: `m0253sp08c0k1` 5 and `d1049sp02c1k1` 0. Its white swirl
  band was particle 19, a ring disc (`PrVT` 12) on the `tone028dc` ramp: a disc's U now runs
  across the band and V around it (every disc in the data has 2–7 points on U and 24–60 on V),
  so it draws a thin bright ring like the game's at t≈25.95; the other discs in the fight
  barely change. The game's ring is wispy from its distortion texture (`TD`, UV set 1), which is
  still unread. The hard-edged rectangles at t≈25–26 had two sources. The dark one was the
  Maelstrom's particle 5, a windmill (`PrVT` 2) drawn as one quad: a windmill is now four blades
  meeting at its centre, the quarter-glow texture's bright corner on the pivot, so it shows as
  the game's soft dark ball (UNVERIFIED layout). The white one was the dragon head catch
  (`n4gw_b_g15_c0v`): camera-facing glows up to 66 m wide, centred 1.7 m under the floor, cut by
  it in a straight line. Particles with `DsSp` (VFXEditor's Soft Particle) now fade over 2 m in
  front of the arena behind them (UNVERIFIED range; `DpOf`, the depth offset, is unread), from a
  depth pass of the arena drawn only while one is live. Ground-lying planes are left out, since
  they would fade away entirely. The pop's Screen glow (particle 0, 29 × the timeline's 2.5)
  now adds less than the game's own flash at t≈25.45, so its size stays. The game's Rewind drop
  shows vertical light shafts ours lacks, and at t≈45 ours draws a white band across the arena
  where the game shows a yellow wall at its north edge.
- A release's goal is held where its target stood when the action landed (`effects.ts`): the
  donut after a dragon head's pop (helpers on the pop spots, t≈25.9, `n4gc_b_g12t0k1`) binds to
  the player who hugged the head and had followed them; in game it stays on the ground. Hit
  timelines still follow their target, with no evidence either way.
- Matching method: the in-app browser throttles a covered window to a few frames a second. Drive
  `main.ts`'s loop by hand instead: hold its `requestAnimationFrame` callbacks, call them with a
  clock advanced 1/30 s each, pin `view.clock.getDelta` to 1/30, and yield to the event loop every
  couple of frames so effect files still load on time. Pair shots with the game recording at
  game time = video − 4.45 s, with the camera pinned on the arena centre.
- The Maelstrom burst's pale column is particle 7: a screen-facing model (model 1, an ellipsoid
  shell) scaled 15 × 15 × 30 with its 40° X tilt applied after it turns to the camera, so its
  long depth axis stands up on screen. Negating the tilt or turning the model about Y before
  the tilt changes the column but gives no round burst either; the game's own burst is mostly
  hidden by its radial blur, with only a thin bright streak rising from the core at t≈24.4.
  A camera-facing model's rotation order needs a view of it without the blur, or a top-down
  recording of the Maelstrom, before it can be changed: about 90 camera-facing particles in the
  fight's effects carry X or Y rotations.
- The light shaft at t≈28.9 is not the Rewind drop: it is `n4g2_b0_g02t0c`, a beam from the sky
  onto the stacked group. In the game it lands as a narrow bright magenta pillar with a white core,
  turning deep blue by t≈29.25. Its timeline starts emitters 9 and 10 only (the 32 m polyline, on
  emitter 5, is never started). Emitter 9 hangs 40 m up turned over, and its light models (12–16)
  draw the pillar: 16 magenta and 13 blue, both Screen with `snic001cc` as TC1 and a colour-to-alpha
  glow on TC2. Ours builds them in the right place and size, but they barely show: the beam is visible only
  against the sky above the arena's north rim. Two causes, neither settled:
  - TC1's alpha averages 0.125, and our combine multiplies by it. VFXEditor names TCAT 1 "Max".
    Nearly every TC1 in these effects carries TCAT 1, though, so read as Max everywhere it would
    square off sprites. Read as Max only on light models with a mask, the beam came out lavender in
    the viewer, but the fight looked no different.
  - Over the bright arena floor a Screen blend adds almost nothing, while drawn additively the same
    meshes show a white line down to the floor. Screen was tuned against the dragon heads' glow
    (trxssq), so it was left alone.
- Next, by size of the gap: the Maelstrom burst's look (see above); the stack beam at t≈28.9 (see above); the white band at t≈45 where the game has a
  yellow wall; the clock tether's brightness; the Spell-in-Waiting marker's orange.
- Joyless Dragonsong has no extracted effect; the fragment of fate needs a human model builder.

**Rules:**
- Debug only; jj with Conventional Commits; never push.
- Game assets (`web/public/assets`, `_framework`, `data`, `extract`, `game-dev`) are never
  committed.
- Comments are sparse and mark unobserved readings UNVERIFIED.
- After a visible change, add a WebP shot and one-sentence caption to `web/public/progress/`
  (`gallery.json`, indent 1, trailing newline).
- Rebuild the demo with `cd web && npm run build` (`dist` about 580 MB, no `game-dev`).
