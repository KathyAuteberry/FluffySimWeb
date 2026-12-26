#!/usr/bin/env node
// Plays the same runs with the sim in the page and in a worker (?simpage turns the worker off), and compares every
// snapshot, its timings aside.
//   node tools/bench/same.mjs [--filter "Crystallize Time"] [--seeds 1,7] [--until 100]
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, loaded, options } from './launch.mjs';

const args = options(), web = resolve(join(dirname(fileURLToPath(import.meta.url)), '../../web')), out = join(tmpdir(), 'fsw-bench');
mkdirSync(out, { recursive: true });
const ids = JSON.parse(readFileSync(join(web, 'public/data/dump/index.json'), 'utf8')).scenarios.map((s) => s.id)
  .filter((id) => id.toLowerCase().includes(String(args.filter ?? 'Crystallize Time').toLowerCase()));
const seeds = String(args.seeds ?? '1,7').split(',').map(Number), until = Number(args.until ?? 100);

// Runs in the page. The bench's faked frame loop stands still, so nothing else steps the sim.
async function play(id, seed, bot, until) {
  const { sim } = window.__fsw, inWorker = !sim.host, hashes = [];
  const wait = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
  await sim.start(id, 0, seed, 4, bot);
  let end = '';
  for (let n = 0; n < until * 60; n++) {
    // Uneven frames, and a player walking about when no bot plays the seat.
    const dt = [1 / 60, 1 / 144, 1 / 40, 1 / 60, 0.07][n % 5], a = n / 90, move = bot ? [0, 0, NaN] : [Math.sin(a), Math.cos(a), a];
    let json;
    if (inWorker) { sim.frame(dt, ...move); while (!sim.arrived.length) await wait(); json = sim.arrived.shift(); } else json = sim.host.Frame(dt, ...move);
    json = json.replace(/"(tickMs|snapshotMs)":[^,}]+/g, '');
    let h = 5381;
    for (let i = 0; i < json.length; i++) h = (h * 33 ^ json.charCodeAt(i)) | 0;
    hashes.push(h);
    end = /"status":"[^"]*"/.exec(json)?.[0] ?? '';
    if (n > 10 && !end.includes('Running')) break;
  }
  await sim.stop();
  return { hashes, end };
}

const results = {};
for (const mode of ['&simpage', '']) {
  const { run, send, close, origin } = await launch({ web, out, width: 320, height: 180 });
  try {
    await send('Page.navigate', { url: `${origin}/?norehearsal${mode}` });
    await new Promise((r) => { setTimeout(r, 500); });
    await loaded(run);
    while (!(await run('!!window.__fsw.sim'))) await new Promise((r) => { setTimeout(r, 200); });
    for (const id of ids) for (const seed of seeds) for (const bot of [true, false]) {
      const r = await run(`(${play})(${JSON.stringify(id)}, ${seed}, ${bot}, ${until})`), key = `${id}, seed ${seed}, ${bot ? 'bot' : 'walking player'}`;
      if (mode) { results[key] = r; continue; }
      const own = results[key], at = own.hashes.findIndex((h, n) => h !== r.hashes[n]);
      const same = at < 0 && own.hashes.length === r.hashes.length;
      if (!same) process.exitCode = 1;
      console.log(`${same ? 'same' : `DIFFERENT from frame ${at}`}: ${key}, ${own.hashes.length} and ${r.hashes.length} frames, ${r.end}`);
    }
  } finally { await close(); }
}
