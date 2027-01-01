# Handover: matching effects to the game

Paste the prompt below into a new session started in this repository.

---

FluffySimWeb (this repository, jj) runs the unchanged FluffySim sim in .NET wasm and draws it
with three.js from assets our own extractor (`tools/Extract`) pulls from the game. The scenario
is FRU P4 Crystallize Time. The effect renderer is `web/src/vfx.ts` (AVFX particles), placed by
`web/src/effects.ts` (casts, releases, tethers, status loops, event objects).

**Goal:** make each effect match the game in shape, size, colour and intensity, frame by frame,
against a reference recording.

**Reference.** `2026-12-23 16-03-29.mp4` in the owner's video folder: 2580×1080 at 60 fps, seed 1,
recorded in game with `/fluffysim replay Crystallize Time seed=1 pose=100,35.4,135.4,100,0,103` at
a field of view of 44.7°. Sim time = video time − 8.45 s. The page shows the same framing with
`?autostart&autopilot&seed=1&pose=100,35.4,135.4,100,0,103`. Both bosses vanish at Akh Morn in it:
that came from the replay's parked camera and is fixed in FluffySim, so it is not something to copy. The game's waymark letters come from a font mod.

Three later recordings, same size, seed and field of view, each show one thing from a camera that
sees it well (sim time = video time − offset):

| Recording | Shows | Page option | Offset (s) |
|---|---|---|---|
| `2026-12-24 10-36-33.mp4` | the Maelstrom from above | `pose=100,45,101,100,0,100` | 6.29 |
| `2026-12-24 10-38-46.mp4` | rim and floor | `pose=100,10,130,100,0,117` | 2.69 |
| `2026-12-24 10-40-56.mp4` | the moving walls | `pose=135,25,100,100,0,100&up=0,0.80,-0.60` | 5.83 |

FluffySim's free camera kept an old up direction in the last one; `up=x,y,z` rolls the page's camera
to match (the value is fitted by eye).

Compare moment by moment: `node tools/bench/bench.mjs --runs 0 --shots 5,12.3 --size 2580x1080
--query pose=… --label new --out <dir>` saves the page's frames, and `node tools/bench/pair.mjs
--video <file> --offset 8.45 --at 5,12.3 --out pairs.png <dir>/new` lays them beside the game's.
Every difference gets traced to one effect and one particle before anything changes.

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
| 11.8 | `d1049_stlp_b0k1` | clock status above each player, hands and teeth included |
| 15.1 | `chn_d1049_quick01k1`, `chn_d1049_slow01k1` | Quicken/Slow tethers with clocks |
| 17.0 | `k5fa_b_g01_c0a1` | fragment of fate's blast, hits all 8 |
| 20.8 | `n4gc_b_g16c0k1`, `n4gc_b_g15c0k1` | |
| 23.0, 28.5, 33.5 | `n4gc_b_g14c0k1` | Maelstrom at the hourglasses |
| 24.8, 25.7, 30.2 | `n4gw_b_g15_c0v` | dragon head catches |
| 25.9 | `n4gc_b_g12t0k1`, `m0103sp_02t*m`, `n4gc_b_g22_c0k1` | |
| 28.8 | `n4g2_b0_g02t0c` | beam down onto the stacked group |
| 29.2 | `m0640_returnmark_c0v` | Return marker |
| 32.3+ | `n4gw_b_g14_c0v` | rising water |

**How the picture is put together** (tested against the recording; keep these):
- Effects mix in display values, not linear light. Lit surfaces leave their shader through a filmic
  curve already encoded (`screenfx.ts` replaces three.js's encoding step), and effects, sky and light
  shafts are drawn over them with their files' raw values. Nine floor, sky and effect samples all
  fitted display-space mixing better than linear. The target is half-float, so overlapping glows pass
  white and bloom from there.
- Particles spawn in file order: base layers first, glows over them.
- Draw priority (`DwPr`) orders particles within one effect. Effects draw one after another, the one
  with the nearest particle last. By priority across effects, the Maelstrom's ring covered the
  Oracle's black ball; by distance alone, the black holes lost their blue eye.
- Within one effect, decals go under the rest whatever their priority (they are part of the ground), then priority, then the file's `DwOT` decides. UNVERIFIED reading, from pictures: 0 (3,290 of
  3,457 files) by emitter, then by the emitter's item list, then by birth; 1 the other way round; 2 farthest first. Tried and wrong:
  by distance (white hourglass beams), by birth alone (the same), by the particle list (a tether's line over its dots).
- A disc's width counts to both sides of its radius: radius 1 and width 1 span 0 to 2.
- An item without an end creates particles until a step key ends it: the telegraph's arrows have
  their trails from that.
- The arena floor glows with its own texture (`LAYER_GLOW` in `scene.ts`). Without it the floor
  outside the light was black, the game's is teal.
- `look` in `screenfx.ts` is fitted to five moments of the recording by eye and by blurred error, not read from
  the game's files. Its `spill` pales colours brighter than the screen can show, as the game's do.
- A camera-facing model shows its +Z side, the front of nearly all of them. Turned away, the status clocks
  lost their hands to culling, and the release's ribbon ran from the camera instead of past it.
- A powder whose texture layout stands still shows its whole picture: 89 effects carry a second, half-shifted
  layout, and read as sheet cells it cut the clock faces' glow in four.
- `motions.json` holds the endless turning, floating and scaling that shared groups give their scenery (SGB action
  records, type 5; `tools/Extract/GroupMotion.cs`). `scene.ts` moves it by the run's clock. "Way 2" records
  (Dancing Mad's debris, one Unending Coil piece) are not understood and stay still.
- A light shaft's coloured mask multiplies, and fog leaves additive pieces alone: it drew a hard dome edge.
- A map effect asks only the pieces of the groups it switches (`judged` in `scene.ts`).
- A head marker that a scenario attaches itself arrives as `vfx/lockon/eff/<number>.avfx`, since the sim has no game
  sheets; `VfxSystem.load` looks its name up.
- The arena's shapes and pictures stay on the server until a piece needs them (`arenafile.ts`, by HTTP
  range): 47 of 180 MB for Crystallize Time. A server or store that answers with the whole file works
  too, without the saving in download. Shapes begin as empty buffers with the file's bounds, so read no
  vertices of a hidden piece. The rehearsal reports each state the arena takes, and `showsPiece` in `scene.ts`,
  which also shows and hides the pieces, says which parts that takes. Another fight picked in the
  menu gets all its phase could show; anything still missed is fetched when it comes, its piece
  hidden until then. An unpacked copy is freed after its upload, so never set `needsUpdate` on one.
- The first play is prepared while the page loads (`warm.ts`): shaders, textures and geometry a
  rehearsal of the fight uses are built then.
- A model's V runs down the texture (`0.5 − v`). Upside down, the release's inverting sphere, the
  Maelstrom's ring and the ice storms all came out wrong.
- A distortion texture's four switches (`bT1`–`bT4`) name UV sets, not texture slots: of 320 distorting
  particles the slot reading contradicts the data in 47, this one in 4. It bends by half its value
  around 0.5. Read by slot, the release swelled into a round ball instead of throwing rays.
- Curves carry random spreads (`XR`, `YR`, `ZR`, `RotR`), drawn once for each particle.
- A particle waiting on its delay (`GenD`) still comes after its emitter has ended: the clock faces at
  t≈12.3. Item influence 6 (None) takes only its owner's place, turn and size.
- A sprite burst's `CCnt` is its total, unless `bCrN` is set (all the endless ones): then it is how many
  live at once. As a limit on the living, the ice at t≈57 grew into a white cloud.
- Effects bound by point sit on the bone the skeleton's `.eid` names (`tools/Extract/Eid.cs`). Assets
  extracted earlier lack `bindpoints.json` and fall back to `BIND_POINT_HEIGHT`; `extract binds
  <skeleton,...>` writes just that file.
- A particle bound to the camera (binder type `lens`) lives in camera space and moves with a quake.
- Draw mode 5 (Reverse) inverts what is behind it: the orange floor and violet sky at t≈12.3.
- `bC2A` turns a texture's luminance (0.299, 0.587, 0.114) into its opacity and its colour into plain white, before
  the textures join. Read out of the game's own shaders: all 7,712 places in `apricot_shape.shpk` and
  `apricot_model.shpk` that take a luminance drop the colour. We used the brightest channel and kept the hue, which
  blew up the compression noise of near-black texels (green and orange blocks along Dancing Mad P5's sky).
  Against the Crystallize Time recording the game's way is closer at 11 of 16 moments, by up to 10.8 of 255 (63 s),
  and at most 0.6 worse at the others.
- Reverse on a glow brighter than white gives less than nothing, which then swallows every glow drawn over it
  (the release's black ball). `clearNegatives` lifts it back to black.
- A shared group's timelines also place pieces (C013, `MapStates.Places`). The glow below the arena is stored 75 m
  too low for t≥62.5 and was lost from view; extract the arena again to get it.
- A map effect's packet names two bits: the upper half is the timeline to play, the lower half the state a latecomer
  sees. **A state is not a set of effects but a list of orders to effects that go on running**: start (C058), stop
  (C019), and fire one of the effect's own triggers (C059, counted from 1); C104 entries hold their fade's length
  (`MapStates.Plays`, written to `mapplays.json`). Forsaken's second state starts the lit ring at once and tells the
  pillar of the first to end only at frame 209; Darklit's towers have no timeline that starts by itself, only
  triggers. `web/src/groups.ts` keeps the effects of each group and passes the orders on.
- Event objects work the same (`eobj.json`, with their `plays`): the state they spawn in, then a beat per change
  (ActorControl 0x19D: state, timeline). Trine's triangles, Apocalypse's lights and Celestriad's towers come this way.
- An effect's timelines give orders too, as clips: KILL ends other timelines of the effect over so many frames, TRG
  fires a trigger, ULLP lets particles leave their loops, END ends the effect.
- A particle whose loop lies inside its life stays in the loop until it is let go. 79 of the 80 effects with
  such particles carry an order that does it; before, Diamond Dust's icicle circles went after 2 of their 8.6 seconds.
- A head marker plays to its own end (Limit Cut's numbers take 8 s or more); only one without an end goes after 6 s.
- What makes the release's sky pale is its inverting sphere (`d1049sp08c0k1` particle 3), not the glows drawn over
  it: at t=12.3 the error against the recording is 76, without the three glows 64, with the inversion at half
  strength 53. Its texture is plain white there and its colour is as the file says, so why the game's is darker is open.
- A `CnOf` of 0.5 brings a powder half its size nearer the camera, so floors don't cut it.
- Simple-animation sprites with `SIPT` 1 start on the points of the model `IJMN`, `SIDT` 5 along the point's normal. Born in the
  middle instead, they piled up: a dust disc in Black Hole, a white ball on Kefka in Graven Image 1 and on Shiva in Diamond Dust.
  UNVERIFIED: the points go in turn, and `CnOf` counts a tenth for them (at the full value Black Hole's dust hid its rocks).
- Simple-animation sprites read their sheet cells, drag, random size, roll and pivot. Their scale counts from the middle
  to the edge, so a sprite of scale 1 is 2 m wide: a square waymark's rising squares are as wide as the one on the
  ground. A plain quad's scale is its whole width (the waymark letters). UNVERIFIED: a powder without the simple
  animation is drawn as the quad.
  Three switches of theirs (0 or 255, by VFXEditor's names) are followed: `bSnP` sizes them by the particle and its emitter too (the
  fragment of fate, scaled 8 to 44, has it off; the rays of Light Rampant's towers, scaled 0.3, have it on), `bBnP` carries them
  along with the particle, and `bSRL` makes one random size of width and height. UNVERIFIED: that `bBnP` leaves out the turn.
- The depth offset is not applied behind the camera, where it cut floor-wide planes across.
- An emitter's child emitter items (`ItEm`) begin with a repeat of its particle items, in all ten
  emitters of the extracted effects that have both. Read as children, they made emitters start
  themselves again and again, each time larger: the screen went white at t≈56.8.
- Particles of a kind are drawn together (`batch.ts`) only where nothing drawn between them overlaps
  them on screen, or both add or both screen, so the picture stays that of drawing each in turn.
- Light shafts fade by their vertices' opacity (`COLOR_0`, exported for `lightshaft.shpk` only).
- An arena material can have two layers, each on its own texture layout, mixed by the vertices
  (`TEXCOORD_1`, `_BLEND`; `blendLayouts` in `scene.ts`). The floor's grid is on the second.
- An effect model has four texture layouts and each texture names one (`UvSN`). The extractor writes
  all four (8 numbers a vertex) when they differ, otherwise one pair (stride 4).
- Colour joined by Add, Subtract, Max or Min comes after the particle's own colour, and so does every
  texture after it. Multiplied in earlier, the Maelstrom's glow turned into a white column.
- A texture's rotation (`UvSt` `Rot`) turns it the other way from three.js's `rotation` on a flipped V.
  Turned backwards, the wall telegraph's bright line lay down its middle instead of along both edges.
- A telegraph whose cast is over fades as a whole in a quarter of a second, arrows included.
- An emitter's colour and opacity multiply those of the particles whose item says so (`PICo` 2, see below).
- A scenario can start an animation by itself (actor control 0x197). `vfx/played.json` maps those
  timelines to their files; the page plays their effects and hides or shows the actor by their C094
  fades. This is how the Oracle is swallowed by a black ball at t≈24.3 and the Usurper returns at 25.8.

**Known gaps:**
- Against the recording, by how much a player notices:
  - the Maelstrom's darkness is grey-lilac, the game's deep blue. The lilac is additive particle 4 of
    `n4gc_b_g14c0k1`, whose colour runs from blue to lilac in 25 frames. Held at its first key it
    matches the game exactly, but nothing in the file was found that says so
    (border type, hue, and leaving the grey texture's own brightness in were tried: the last only turns it black)
  - the upper Maelstrom's eye is red, the game's blue
  - the Maelstrom's closing flash (particle 18, t≈31.0) is as large as the game's but about 0.05 s late,
    so a single frame there can look far too white
  - the blasts at t≈12.3 and 17.3 are harder and whiter than the game's
  - the glow under the rim is brighter than the game's, near white below the platform. The rim itself
    (particle 2 of `n4gw01dmg2_y1`, unlit) matches
  - the moving walls' telegraph matches across its edge, but leaves about 0.3 s after the game's; only
    its brightest line is softer in the game
  - the clouds of the arena's change (t≈1–2.5 and 62.5–64) match in timing and shape, but the gaps between them
    are black where the game's are blue and purple, and the game's clouds also pale the floor. The page swaps the
    arena in one step half-way; the game fades over 15 to 30 frames
  - the sky lacks the game's faint grid and has less blue haze; where they come from was not found (not `spa00a`)
  - the ice storms at t≈26–27 (`n4gc_b_g12t0k1`): particle 12 is black where the game's is blue, and the clouds of
    particles 0 and 1 are paler than the game's. The multiply rule they use matches elsewhere
  - the rims of the large clock rings are a little too thick
  - the release (t≈11.7–13): the sky after it is a lighter, greyer blue than the game's, so the vignette over it
    (`d1049sp08c0k1` particle 0) may be too weak (its distance is not the cause); the closing white-out comes
    about 0.3 s early
- Unread or guessed fields, each marked UNVERIFIED in `vfx.ts`:
  - a figure's bind points (`bindpoints.json`) give a bone, an offset and a turn; the turn is not used
  - distortion textures (`TD`): the Crystallize Time release ring (`d1049sp08c0k1` particle
    20) is a broad faint band where the game shows a thin white line
  - binder carry-over (`COF`)
- Quicken/Slow clocks: faces and hands match; the tether through them is a faint line where the game draws a
  bright wavy white one.
- Over the LAN (`http://<host>:4173`, an insecure origin) icons failed to load. Check
  `isSecureContext`-dependent code first. The black dome seen there at about t=11.7 is
  `d1049sp08c0k1` particle 23, a near-black alpha-blended sphere about 18.6 m across, as the
  file asks. The game camera sits inside it, so it shows as the dark backdrop of the release;
  a camera pulled out past it sees a dome. The page's camera now stops at the game's 20 m.
- Screen effectors: the radial blur at the big hits (t≈12, 17, 25.9, 30) is the effect files'
  own `Efct` effectors, attached by an emitter's `EfNo` and run with it at its position
  (`vfx.ts`, drawn by `screenfx.ts`). EfVT 7 radial blur, 6 and 9 camera quake, by VFXEditor's
  `EffectorType`; point lights (0) light the
  arena (`glows.ts`, below). Each live blur sends the frame through a
  half-float target and one zoom-blur pass; only the strongest blur draws. UNVERIFIED readings,
  matched by eye: radii in half screen heights, the blur ramping in from the inner to the outer
  radius, curved by gradation; length the share of the way to the centre a streak reaches;
  fade by the camera's distance for both fade base points; an effector lasts its timeline item's
  window. Onsets land within about 0.1 s of the game at t≈12 and 17; at t≈25.9 ours peaks some
  0.4 s before the game's.
- Hourglass glow: `bg.shpk`/`bguvscroll.shpk` materials with an emissive colour glow through
  their `_s` texture's alpha, exported as the glb's emissive map when it covers under a quarter of
  the texture (the floors' masks cover most of theirs and turned them white; those pieces glow by their own
  picture instead). The HDR colour is
  scaled to keep its hue. The glass (`bguvscroll.shpk`) and the Fragment of Fate's crystal are drawn from the arena's own files.
- Sky: the space dome (`n4gw_a3_spa01a`, no diffuse, emissive 1) is drawn self-lit, its grey
  clouds tinted by a pulse every 2 s from t≈1.75 through green, cyan, blue, magenta, red and
  yellow, fading between pulses, and dark blue before the first and after t≈63.5. All of it was
  read off the recording.
  What drives the colour is not known: the weather's `.envb` holds no such track that we can read. In a
  recording of Ultimate Relativity the same pulses begin with the second hue, not the first; the page starts
  both fights with green. From t≈62.5 the star dome (`n4gw_a0_spa`) shows, unpulsed.
- Exalines: the omen's chevrons come from a child emitter on a model's emit points, which the
  page now runs. The Tidal Light wall's `dist_*` texture bends rather
  than masks, so it is no longer read as a mask; the wall still reads brighter than in game.
- Jitter: frame-to-frame flicker measured over the floor and sky follows the camera, which is
  aliasing of fine texture detail; the game hides it with its anti-aliasing.
- Boss casts: a boss stands still while casting where the game's own row names no cast animation (Oracle, Usurper,
  Perfect Alexander's Fate Calibration, some of Kefka's and Chaos's). The extractor prints a start it cannot find.
- In the recording neither boss is seen for the first 20 s, though the scenario spawns both at once.
- The white wash at t≈23–27 was the Maelstrom (`n4gc_b_g14c0k1`), not the dragon heads' pop.
  Its ground glow (particle 4, 25 m) took its emitter's scale of 4; an emitter item's influence
  type (`PICd`, VFXEditor's ParentInfluenceCoordOptions) says it should not, so items of type 0
  or 6, or 1/7 without `ICbS`, now keep only their owner's scale (`vfx.ts`). Its burst (particle 7) is cut by a TC3 mask that
  scrolls off at frame 43; TC3/TC4 are now read (their joins: see the shaders below). The burst, core and flash (emitter 1,
  started at frame 30) come as it starts, with the game's radial blur at t≈24.05: their items are of `CrTm` 1, for which its
  count (0 at frame 0, 1 at 30, 0 at 40) means nothing. For items of `CrTm` 0 a count still reads a segment's type from its
  later key and a step key's value from just after the key before it (UNVERIFIED). Other curves
  still hold a step key's value, and `Curve.sample` takes a segment's type from its earlier key
  and draws spline as linear. Under this rule two emitters outside this fight emit only once
  or not at all: `m0253sp08c0k1` 5 and `d1049sp02c1k1` 0. Its white swirl
  band was particle 19, a ring disc (`PrVT` 12) on the `tone028dc` ramp: a disc's U now runs
  across the band and V around it (every disc in the data has 2–7 points on U and 24–60 on V),
  so it draws a thin bright ring like the game's at t≈25.95; the other discs in the fight
  barely change. The game's ring is wispy from its distortion texture (`TD`, UV set 1).
  The hard-edged rectangles at t≈25–26 had two sources. The dark one was the
  Maelstrom's particle 5, a windmill (`PrVT` 2) drawn as one quad: a windmill is now four blades
  meeting at its centre, the quarter-glow texture's bright corner on the pivot, so it shows as
  the game's soft dark ball (UNVERIFIED layout). The white one was the dragon head catch
  (`n4gw_b_g15_c0v`): camera-facing glows up to 66 m wide, centred 1.7 m under the floor, cut by
  it in a straight line. Particles with `DsSp` (VFXEditor's Soft Particle) now fade in
  front of the arena behind them, from a depth pass of the arena drawn only while one is live. The pop's Screen glow (particle 0, 29 × the timeline's 2.5)
  now adds less than the game's own flash at t≈25.45, so its size stays. The game's Rewind drop
  shows vertical light shafts ours lacks, and at t≈45 ours draws a white band across the arena
  where the game shows a yellow wall at its north edge.
- A release's goal is held where its target stood when the action landed (`effects.ts`): the
  donut after a dragon head's pop (helpers on the pop spots, t≈25.9, `n4gc_b_g12t0k1`) binds to
  the player who hugged the head and had followed them; in game it stays on the ground. Hit
  timelines still follow their target, with no evidence either way.
- The light shaft at t≈28.9 is not the Rewind drop: it is `n4g2_b0_g02t0c`, a beam from the sky
  onto the stacked group. Since the bloom and the spreading of particles it stands at the right place and
  time in the right colours, but dimmer, and without the game's white core at the start.
- Next, by size of the gap: the Maelstrom's darkness; the stack beam's white core; the ice storms; the clock
  tether's brightness.
- Joyless Dragonsong has no extracted effect.
- A variant's effect on a body with a surface (`m0253` `vm0002`, a dark bubble round the dragon heads; `m0295`
  `vm0001`, a growing white ball over Chaos) shows in ModelStates 21 to 23 only, those whose BNpcState rows carry
  the sheet's last flag (UNVERIFIED reading, agrees with recordings). A variant without a surface always shows its own.

**What the game's own shaders do** (read from the disassembled `apricot_*.shpk`, or from the files where it says so):
- The first texture: `TCCT` 0 leaves its colour white and `TCAT` 0 its opacity whole; 1 uses them. The next ones join it
  in order, before facing and before the particle's own colour: colour 0 multiplies, 1 adds, 2 subtracts, 3 takes the
  larger and 4 the smaller, 5 leaves it; opacity multiplies, takes the larger or smaller, or is left. Until December
  2026 the page added such textures after three.js had made the colour, so none of them was ever drawn.
- An opacity-only texture (A8, and the others that hold no colour) is black to the shader. Until January 2027 the extractor wrote
  417 of them white, so each of the 140 particles that add one (`TCCT` 1) gained full white: the cone telegraphs hold two and burned out.
- A palette (`TP`, 95 particles) recolours the first texture before the others join: each channel's value plus `POff` is the place
  in the ramp its own channel is read from. With `bC2A` only the opacity varies. UNVERIFIED: that `POff` is added as it stands.
- A particle with `DsDw` writes depth (507 particles, 198 files, nearly all solid bodies): only its nearest surface shows, and nothing
  behind it that is drawn later. Without it every layer of the rising Omega (`m0515show_sp01c0c`) added up to white.
- Facing: `max(|n·v|, 1e-5)^FrC` runs from `ColB` at the rim to `ColE` in the middle.
- Draw modes 9 to 12 are modes 1 to 4 with 8 added (files).
- A texture named `dist_*` is drawn like any other when it is the first one. Until January 2027 the page left such alpha-blended
  particles out as heat haze it could not draw. Eight of the 13 in the data are the black column every waymark stands in: without it
  the spikes, the beam and the rising squares were lost against a bright floor.
- Screen and Reverse multiply the colour by the opacity before either is cut to 1, then cut the product to 1 (`mul_sat` in the
  particle shaders). Uncut, a glow past white took light away from what was already bright.
- The depth offset (`DpOf`) is added to the depth the game writes. Over a near plane of 0.1 m (UNVERIFIED) that is ten times as many
  metres toward the camera (`NEARER`). Two places show it: on a fading floor the waymarks' spikes reach about 0.25 m below the ground, and
  Omega's sniper cannon hits show their glow on the floor in front of them, where plain metres cut them off in a straight line.
- Light on particles, from the game's code and particle shaders: `EvAR` and `DlAR` are percentages of the arena's ambient and sun light.
  A particle with neither glows by itself. For the others the squared colour is multiplied by `lerp(white, sun, DlAR) + ambient x EvAR`
  and the root taken again: about 3,400 particles, nearly all of them alpha-blended smoke and debris, which used to show pure white. UNVERIFIED: that the sun
  counts whole (the shader has a strength and a share of `n.l` for it, filled from fields the files mostly leave out), and that
  `EnvT`/`DirT` 1, a second pair of lights, may be read as the first.
- Point lights (`EfVT` 0, 422 files): one pass over the finished arena brightens what is there, by depth. UNVERIFIED, fitted to one
  light in one recording (the green under the meteor circles of Death of the Heavens): strength, a reach of 12 m, and that it
  fades by twice `Attn`. `DstS` is not read. They do not light characters.
- Not applied: the particle shaders multiply every colour by a factor from the tone map (`g_ToneMapParameter`, `g_ToneMapSampler`),
  whose values are not in the files; `bATM` is the likely switch for it (UNVERIFIED). In recordings of dark arenas (Omega's P3, Dancing Mad's P1) all glows are brighter and paler
  than the page's. UNVERIFIED that this factor is why; the owner's ReShade is the other candidate.
- Open: the white core of Omega's sniper cannon hits (`z3of_b0_g01c0c`, Transition at 27 s) is larger and thicker than in a recording. Its
  flat streak (particle 12, 30 x 5) makes most of it. Ruled out: the soft fade and the offset (they mend the glow around it), and two hits
  on one spot. Without bloom and spill a third of the white goes; both are fitted to other fights. The streak is drawn once, its four quarters
  do not overlap. Standing upright instead of facing the camera it is thinner, nearer to the recording, and a fifth of the white goes, but all
  959 windmills with rotation base 10 would follow, the Maelstrom's round dark ball among them: not done. Not tried: the tone map's factor.
- A soft particle's opacity is `(distance to the scene / SPFR)²`, for discs too, and its place includes `DpOf`. Not applied to shapes
  lying in the floor: with the same rule for them FRU's Mirror, Mirror stood in smoke at 30 s.
- Rotation base 9 (tree) turns only about the particle's own Y axis: the blue glow and lightning round the Graven Image
  cannons' white core. As a full billboard they were not seen at all.
- A decal ring is a band `WID` either side of half its radius, open by its fan (`RF`), and its texture runs from the rim
  (0) to the middle (1): Kefka's tank buster cone opens outward and Light Rampant's orange circles have a bright rim.
- `RvR/G/B` colours the whole effect (116 files); every spread ring of FRU has 2.
- `TLst` can list several pictures: `TxN` turns through them, `TxNR` picks one by chance (38 particles, the torches among them).
- An emitter item that overrides a particle's life (`bOvr`, `OvrV`) stretches its curves with it. Of the closing curves in
  the files 3,137 end on the particle's own life and 36 on the override, and the Graven Image cannon beams last as in the game.
- A quad's scale is along the particle's axes, so one lying flat (`RBDT` 1) is X wide and Z deep.
- An item's delay (`GenD`) stands between the ones of a lot, the first included: k-th at k x `GenD`. Child emitters wait for it too:
  the black balls of Kefka's Limit Cut charges come one after another along his way.
- A binder's position curve (`PrpS`/`PrpG`) runs in its owner's directions. In the world's, Kefka's flames ran south whichever way he charged.
- A camera binder (`BnVr` 3) without `Dst` stands at the camera (39 files). Left in the arena, its screen-wide quads were the
  pale rectangles of Black Hole's last Blizzard III and Kefka Says at 27.6 s.
- A tether's texture covers `Len` metres (32 as a rule), not the tether; its emitter's `Pos` moves the end it starts from.
- Ribbons of one tether are equally far away, so the order their emitter makes them in decides which is on top. In the
  recording a black hole's tether is a wide orange band, a thin dark line over it, and the dots over both.
  That line is a row of dark dashes. Its texture, `chn_px01ah`, is DXT1 and clear over 79% of its area by the format's
  one-bit alpha, which Lumina drops: written as opaque black it made the whole ribbon a dark red band. The extractor
  puts it back (`Vfx.WithClearTexels`; of the 13,330 effect textures, 15 are more than a tenth clear).
- A ribbon's `Wd`, as a disc's width, counts to both sides of its middle: Delta's braided tethers are twice as wide in
  the recording as when it was the whole width. Lasers (`Wdt`) are still drawn by the whole width (UNVERIFIED).
- A tether's V starts at 0 at its owner and falls toward the target. It shows only where a texture is stretched by a
  fraction: the black hole's orange band is a tenth of `chn_px01ah`, opaque on one side of its middle, clear on the other.
- A decal (`PrVT` 10 and its ring) colours the arena within its box, so nothing shows past the arena's rim. The page draws it as a flat
  quad and leaves out pixels whose arena surface lies outside the box, read from the arena's depth. `apricot_decal.shpk`: the box is half
  the scale each way, it fades over the last fifth of its half height, and U and V run from its +X, +Z corner.
- `CCOT` is the order a position joins scale and turn: with 0, 4 and 5 it is in metres, with 1, 2 and 3 in the particle's own scale
  (of decals shifted by half their length, all 51 written 0.5 have 1 to 3, and 100 of 108 written in metres have 0).
- An upright billboard (`RBDT` 4, 8) drops its emitter's and owner's turn about Y before it faces the camera; their tilt stays. With the turn
  kept, the tank buster's arrow stood edge-on over a player looking sideways.
- Texture border type 2 mirrors, in telegraphs too: 31 of the 61 hold half a picture, drawn at scale 2 and shifted by half.
- A timeline that only plays a motion (`warp/warp_start`: "play cbbm_warp_1") has its effects, sounds and fades in that motion's
  own PAP, per skeleton; `tmb.json` and `played.json` keep them as `<timeline>.tmb@<skeleton>`.
- A BNpcState row with `Slot` 2 makes the client warp the actor out by itself, 1.25 s after actor control 0x5FB (UNVERIFIED: read off
  Limit Cut's Kefka, the only one simulated).
- An emitter with a life of 0 still makes its first round (19 files, the Exaflares' fire in P5 among them).
- An emitter has at most `ClCn` particles and child emitters alive at once, all its items together; at that it makes no more until
  one ends (0 or less: no limit). Read from the game's program: what makes one leaves when the emitter's count of living ones has
  reached it, and the count falls as one is taken out. 30 in most emitters. Without it the smoke of FRU's House of Light had some
  115 puffs to a cone where 7 and 8 are allowed, and filled the sky pink.
- A cylinder emitter (`EVT` 4) with `GeMT` 3 sends what it makes round its `DivX` divisions in turn, the first on Z: 238 of 347 items
  number as many as the divisions. The other methods stay by chance. UNVERIFIED: which way round they go.
- The page's caps (160 of a particle, 64 of a child emitter) count each kind in the file on its own. As one cap for the effect, 18 of
  2,197 effects lost whole parts to their first crowd; the largest now holds 927 particles (TOP P5 Sigma).
- UNVERIFIED: a boss's materials glow by its animation state (0x3E): state n of a slot plays `overlay/spn` of the model's
  `material.pap`, whose bones 1, 2, … are the materials by letter and move by the red, green and blue factor.
- `ModelSkin` and `Dissolve` particles recolour a character or the floor; the page leaves them out.
- When an item makes its things (`CrTm`), as the client does it: 1 makes all `CrCn` as the emitter starts and never looks at
  the emitter's count (`CrC`) or interval; 0 makes `CrC` there and then again every interval, and has no use for `CrCn` or
  `GenD`; 2 makes `CrCn` as the emitter ends. `CrPr` is rolled for each thing. UNVERIFIED: nothing of 2 when the effect is stopped.
- A model emitter gives each thing one point, its items sharing one counter: the next (`GeMT` 1, 3; in the order of `VNum`, which is 0, 1, 2… in every file) or
  any (0, 2). Sent from every point, Wave Cannon 2's sparks were five times as many and hid the arena in white.
- `vfx/common/eff/gl_target1.avfx` is the ring of an action being placed, scaled by its `EffectRange`: the bright
  ring is drawn at about 0.9 of that range, in the game too. It fades in over 16 frames and out by its first trigger, and keeps its
  colour at the edge of the range. Any other action ends the aiming and goes off. The words above it are Addon row 3343.
- A child emitter takes its parent's turn by the same item flags as a particle (`PICd`, `ICbR`). 233 files turn an emitter and have a
  child that does not take it; TOP's Wave Repeater lasers stand upright on a ring turned 90 degrees.
- An actor spawned unseen appears by an action whose release is kept under `show`, whether that timeline fades it in or not (P3 Omega's
  does not). FluffySim relies on the client for it.
- An emitter that is over goes on placing what it made, until its owner leaves: P4 Eyes' orbs grow long after their emitters' 60 frames.
- UNVERIFIED and not copied: the client's interval timer seems to make a round both as it runs out and as it is set again a frame later.
- A body's own effect ends by its first trigger (KILL over some frames), not at once.
- `Math.random` is a fixed sequence in the bench, so one particle more moves every ribbon after it: Crystallize Time at
  12.3 s scores 59 to 85 by that alone. Repeat a comparison with shifted rolls before blaming a change.
- An emitter's scale may fall to 0 (288 emitters in 196 files). three.js cannot take such a matrix apart and answers with
  full size, so the page keeps a scale of at least 0.0001; without it the slashes beside Pandora flashed up black.
- An emitter item's `PICo` says whether its particle takes the emitter's colour (2) or not (0): 72% of the 2s but 4% of the
  0s sit on an emitter whose opacity changes. Read since 2026-12-30: before, every particle took it, and the turning marks of
  Ultimate Relativity (`m0489_stlp_*`) were orange where the game's are white. 1 (109 items, 106 of them on an emitter with a
  colour) is read as 0, UNVERIFIED: read as "the colour at the particle's birth" the same chevrons ran from white to orange.
- Not read: the palette texture (`TP`, 96 particles).

**Rules:**
- Debug only; jj with Conventional Commits; never push.
- Game assets (`web/public/assets`, `_framework`, `data`, `extract`, `game-dev`) are never
  committed.
- Comments are sparse and mark unobserved readings UNVERIFIED.
- After a visible change, add a WebP shot and one-sentence caption to `web/public/progress/`
  (`gallery.json`, indent 1, trailing newline).
- Rebuild the demo with `cd web && npm run build` (`dist` about 580 MB, no `game-dev`).
