# Frame benchmark

`node tools/bench/bench.mjs --runs 2 --overdraw 15` plays Crystallize Time (seed 1, autopilot) in a
headless Chromium and prints CPU and GPU time per frame, draw calls, particles, overdraw and the ten
worst moments. It writes every frame to `<out>/<label>.json`.

`page.js` replaces the page's clock, frame loop and `Math.random`, so the same frame of the same run
can be drawn twice: `--shots 11.7,24.1` saves such frames, and `compare.mjs a b` measures how far
two sets of them differ. A frame counts as the larger of its CPU and GPU time, since the two run
side by side. With several runs each frame keeps its best time, because whatever else the machine
does only ever adds to it; a running game still inflates every number.

The first ("cold") run loads assets and compiles shaders; its hitches are reported apart.

- `--late` lists the shaders, textures and geometry the first run still had to build while playing.
- `--profile` writes a CPU profile; `profile.mjs <file> <frames>` lists self time per function.
- `--query "cam=180,20,20"` adds page options, `--size 2560x1440` changes the window.
- `pair.mjs --video <recording> --offset 8.45 --at 5,12.3 --width 900 --out pairs.png <dir>/<label> …`
  lays saved frames beside a game recording's, one row a moment, one column a label. `--offset` is
  the video time at which the sim's clock reads 0.

`tour.mjs --filter "<part of a fight's name>"` plays every fight that matches once, on autopilot, and
lists what the page could not show: files asked for in vain, errors, actors without a model, telegraphs
and tethers drawn with a stand-in. It saves a picture every 5 s and a summary in `tour.json`. A fight's
files have to be extracted first (`Extract dump web/public/data/dump`, all fights in one run: the lists
of actions, timelines and sounds are written anew each time).

`tour.json` also keeps `gaps`: effects the sim still wants while nothing of them is on screen, with how long and
from when. Most are finished flashes; compare the time with the scenario's own events.

`keys.mjs --scenario "<fight>" --shots 14,20` plays a fight with W, A, S and D: it watches the autopilot's walk
once and then walks it with autopilot off.

`same.mjs --filter "<fight>" --seeds 1,7` plays the same runs with the sim in the page and in a worker
and compares every snapshot of the two, its timings aside. The page runs the sim in a worker; the tools that
step a clock of their own ask for it in the page (`?simpage`).

`pace.mjs` plays against the wall clock, with the sim in the page and in a worker by turns, and counts the
frames that were not ready in time.
