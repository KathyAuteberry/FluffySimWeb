# Which fights the page plays

Checked with `tools/bench/tour.mjs` (seed 7, autopilot, first strategy in the list), which plays a
fight in the page, saves a picture every five seconds and lists every model, effect and action
animation the page asked for and lacks. Pictures were looked at by eye; only FRU's Crystallize Time
was compared with a recording of the game. Headless, all 141 scenarios and every strategy clear.

"Clears" is the tour's result. "Looks" names what is visibly missing or wrong; "Fine" means nothing looked
broken, not that it matches the game.

| Fight | Clears at | Looks |
|---|---|---|
| Futures Rewritten (Ultimate) — P1 Fall of Faith | 30.0 s | Fine |
| Futures Rewritten (Ultimate) — P2 Diamond Dust | 65.0 s | Fine; the trees outside are unverified |
| Futures Rewritten (Ultimate) — P2 Mirror, Mirror | 38.0 s | Fine; the trees outside are unverified |
| Futures Rewritten (Ultimate) — P2 Light Rampant | 50.0 s | Fine; the trees outside are unverified |
| Futures Rewritten (Ultimate) — P3 Ultimate Relativity | 66.0 s | Fine; hourglasses are crystal stand-ins |
| Futures Rewritten (Ultimate) — P3 Apocalypse | 59.0 s | Fine |
| Futures Rewritten (Ultimate) — P4 Darklit Dragonsong | 37.0 s | Fine; the fragment is a crystal stand-in |
| Dragonsong's Reprise (Ultimate) — P1 The Holy See The Holy See — South-first / HMRT (Elemental) | 153.8 s | Fine; scenery of several stages stands together, unverified |
| Dragonsong's Reprise (Ultimate) — P2 King Thordan Strength of the Ward — Part 2 (Elemental) | 22.0 s | Fine; scenery of several stages stands together, unverified |
| Dragonsong's Reprise (Ultimate) — P3 Nidhogg Nidhogg — Easthogg (Elemental) | 129.0 s | Fine; scenery of several stages stands together, unverified |
| Dragonsong's Reprise (Ultimate) — P4 Eyes Eyes (Elemental) | 169.7 s | Fine; scenery of several stages stands together, unverified |
| Dragonsong's Reprise (Ultimate) — P5 Alternate Thordan Wrath of the Heavens (Elemental) | 89.1 s | Fine; scenery of several stages stands together, unverified |
| Dragonsong's Reprise (Ultimate) — P6 Double Dragons Hallowed Wings 2 to Cauterize (Elemental 5-1) | 90.0 s | Fine; scenery of several stages stands together, unverified |
| Dragonsong's Reprise (Ultimate) — P7 Dragon-king Thordan Exaflare's Edge (Elemental) | 39.5 s | Fine; scenery of several stages stands together, unverified |
| Dancing Mad (Ultimate) — P1 Graven Image 1 | 56.0 s | Fine; scenery of several stages stands together, unverified |
| Dancing Mad (Ultimate) — P2 Trine | 34.0 s | Fine; scenery of several stages stands together, unverified |
| Dancing Mad (Ultimate) — P3 Limit Cut | 60.3 s | Fine; scenery of several stages stands together, unverified |
| Dancing Mad (Ultimate) — P4 Kefka Says | 126.1 s | Fine; the black screens at 22, 37 and 52 s are an authored black hole |
| Dancing Mad (Ultimate) — P5 Ultima Repeater | 20.2 s | Kefka is invisible: his model file is empty in the install |
| The Omega Protocol (Ultimate) — P1 Pantokrator | 62.8 s | Fine |
| The Omega Protocol (Ultimate) — P2 Party Synergy | 39.7 s | Fine; near-white background unverified |
| The Omega Protocol (Ultimate) — P3 Transition | 41.0 s | Fine; background unverified |
| The Omega Protocol (Ultimate) — P4 Blue Screen | 58.0 s | Fine; near-white background unverified |
| The Omega Protocol (Ultimate) — P5 Omega | 64.6 s | Fine; near-white background unverified |
| The Omega Protocol (Ultimate) — P6 Exasquares/WC2 | 29.2 s | Fine |
| Futures Rewritten (Ultimate) — P4 Crystallize Time | 80.6 s | Compared with a recording; gaps in [VFX-HANDOVER.md](VFX-HANDOVER.md) |
| Futures Rewritten (Ultimate) — P5 Full Phase | 259.4 s | Fine |
| Futures Rewritten (Ultimate) — P5 Fulgent Blade | 42.0 s | Black streaks between the blades |
| Futures Rewritten (Ultimate) — P5 Paradise Regained | 54.3 s | Fine |
| Futures Rewritten (Ultimate) — P5 Polarizing Strikes | 25.0 s | Fine |
| Futures Rewritten (Ultimate) — P5 Pandora's Box | 21.1 s | Fine |
| The Epic of Alexander (Ultimate) — P1 Living Liquid | 69.1 s | Fine |
| The Epic of Alexander (Ultimate) — I1 Limit Cut | 35.3 s | Fine |
| The Epic of Alexander (Ultimate) — P2 BJ/CC | 184.7 s | Fine; plasma shield is a purple stand-in (model type 5) |
| The Epic of Alexander (Ultimate) — I2 Temporal Stasis | 27.8 s | Fine |
| The Epic of Alexander (Ultimate) — P3 Inception | 93.8 s | Fine |
| The Epic of Alexander (Ultimate) — P4 Fate Calibration α | 108.9 s | Fine |
| The Weapon's Refrain — P1 Garuda Midruda | 26.2 s | Fine |
| The Weapon's Refrain — I1 Ifrit Dash | 8.2 s | Fine |
| The Weapon's Refrain — P2 Ifrit Nails and Crimson Cyclones | 126.5 s | Fine |
| The Weapon's Refrain — P3 Titan Waking Titan | 56.3 s | Fine |
| The Weapon's Refrain — P4 The Ultima Weapon Ultimate Suppression | 53.9 s | Fine |
| The Unending Coil of Bahamut — P1 Twintania Full Phase | 135.0 s | Fine |
| The Unending Coil of Bahamut — I1 Heavensfall | 27.0 s | Fine |
| The Unending Coil of Bahamut — P2 Nael Seventh Umbral Era | 22.0 s | Fine |
| The Unending Coil of Bahamut — P3 Bahamut Grand Octet | 53.9 s | Fine |
| The Unending Coil of Bahamut — P4 Adds Full Phase | 142.7 s | Fine |
| The Unending Coil of Bahamut — P5 Golden Bahamut Exaflares | 24.5 s | Fine |
| Another Aloalo Island — Ketuduke Angry Seas | 27.0 s | Fine |
| Another Aloalo Island — Lala Angular Addition and Arcane Blight | 25.0 s | Fine |
| Another Aloalo Island — Statice Trick Reload and Trigger Happy | 70.0 s | Fine |
| Another Aloalo Island — Statice Present Box and Fireworks | 29.5 s | Fine |

52 of 141 scenarios were played in the page, at least one for each phase; the rest only headless.

## Causes shared by several fights

- **Arena layers of other phases.** A territory keeps the scenery and lights of all its phases. The
  game's own packets name the active ones only where a capture exists (FRU P4), so
  `web/src/arenas.ts` picks by the layers' names for Unending Coil, Weapon's Refrain, Alexander and
  Omega (UNVERIFIED). Dragonsong and Dancing Mad number their stages differently, so several phases'
  pieces still stand together there, and only their lights are held back.
- **Forms.** A status that turns its holder into something else (Transfiguration) names a
  Transformation row; the sim reports it as the actor's `form` and the page swaps the model.
- **Demihumans** (Thordan's knights) wear what their NpcEquip row names, each piece with a variant of
  its own.
- **Not in the install or not read:** Dancing Mad P5's Kefka (19511, its model file is empty), the
  spear 11810, Alexander's plasma shield (11343, a model type not read), event objects without effects
  (2000182, 2002872, 2006588, 2007457).

## Recordings that would settle something

Same settings as the Crystallize Time recordings: autopilot, seed 1, the first strategy in the list, camera
still, zoomed out and looking down from the south, interface hidden if possible. The seat doesn't matter here.
Several starts can go into one video. Most useful first.

1. **Dragonsong's Reprise**, one video. *P2 Strength of the Ward — Part 2* in full (22 s), then the first
   10 s of *P1 The Holy See — South-first*, *P3 Nidhogg — Easthogg*, *P4 Eyes*, *P5 Wrath of the Heavens*,
   *P6 Hallowed Wings 2* and *P7 Exaflare's Edge*. Which floor, sky and lights belong to which phase? Ours
   shows nearly the same arena in all of them. In P2 at 2 to 12 s: the knights' colours and how they stand.
2. **The Omega Protocol**, one video. The first 10 s of *P1 Pantokrator*, *P2 Party Synergy*,
   *P3 Transition*, *P4 Blue Screen*, *P5 Omega* and *P6 Exasquares*. Is the space around the arena
   nearly white, as ours is in P2 to P5, and how bright is the floor?
3. **Futures Rewritten**, one video. *P5 Fulgent Blade* in full (42 s): are there black streaks between
   the blades, and what covers the ground outside the ring? Then the first 10 s of *P2 Light Rampant*: do the trees
   stand outside the arena?
4. **Dancing Mad**, one video. The first 10 s of *P1 Graven Image 1*, *P2 Trine*, *P3 Limit Cut*,
   *P4 Kefka Says* and *P5 Ultima Repeater*. Which scenery belongs to which phase, and does Kefka show in P5?
5. **The Epic of Alexander**, *P2 BJ/CC* from 90 to 102 s only: what the plasma shield looks like.

None needed: Weapon's Refrain, Unending Coil, Another Aloalo Island (the files name what belongs where), and
Crystallize Time (recorded already).
