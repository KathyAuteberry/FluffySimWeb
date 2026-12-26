#!/usr/bin/env node
// Plays Crystallize Time against the wall clock at 60 frames a second, with the sim in the page and in a
// worker by turns, and counts the frames that were not ready in time. The other tools step a clock
// of their own and cannot tell how a worker's answers keep up.
//   node tools/bench/pace.mjs [--web web] [--rounds 2] [--until 80] [--size 1920x1080] [--rate 60] [--out dir] [--a query] [--b query]
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, loaded, options } from './launch.mjs';

const args = options();
const web = resolve(args.web ?? join(dirname(fileURLToPath(import.meta.url)), '../../web'));
const out = resolve(args.out ?? join(tmpdir(), 'fsw-bench'));
const [width, height] = (args.size ?? '1920x1080').split('x').map(Number);
const slot = 1000 / Number(args.rate ?? 60), until = Number(args.until ?? 80);
mkdirSync(out, { recursive: true });
const { run, send, close, origin } = await launch({ web, out, width, height, browser: args.browser });

// `lag`: how many frames the drawn state stood still since the sim's last answer.
const play = `(async () => {
  const cpu = [], lag = [], late = [];
  let still = 0, before = -1, due = Date.now(), at = due;
  while ((__fsw.last?.t ?? 0) < ${until} && __fsw.last?.status === 'Running' || cpu.length < 60) {
    const now = Date.now(), f = __bench.step(Math.min(0.1, (now - at) / 1000));
    at = now;
    due += ${slot};
    const end = Date.now();
    cpu.push(f.cpu);
    if (end > due) { late.push([f.t, f.cpu, f.sim, f.update, f.vfx, f.render].map((n) => +n.toFixed(1))); due = end; }
    still = f.t === before ? still + 1 : 0; before = f.t; lag.push(still);
    await new Promise((r) => setTimeout(r, Math.max(0, due - Date.now())));
  }
  return { cpu, lag, late };
})()`;
const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))].toFixed(1);

try {
  for (let round = 0; round < Number(args.rounds ?? 2); round++)
    for (const [name, query] of args.only ? [['page', args.only === true ? '' : args.only]] : [['page', args.a ?? 'simpage'], ['worker', args.b ?? '']]) {
      await send('Page.navigate', { url: `${origin}/?autostart&autopilot&seed=1${query ? `&${query}` : ''}` });
      await new Promise((r) => { setTimeout(r, 500); });
      await loaded(run);
      await run('__bench.load(1 / 30)');
      for (const pass of ['first', 'second']) {
        await run('__bench.restart(1)');
        const { cpu, lag, late } = await run(play);
        console.log(`${name} ${pass}: ${cpu.length} frames, cpu p50 ${at(cpu, 0.5)} p95 ${at(cpu, 0.95)} p99 ${at(cpu, 0.99)} max ${at(cpu, 1)} ms; `
          + `${late.length} missed their slot; state repeated in ${lag.filter((n) => n === 1).length} frames, older still in ${lag.filter((n) => n > 1).length}, oldest ${Math.max(...lag)}`);
        console.log(`  worst: ${late.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, c, s, u, v, r]) => `t=${t} ${c} ms (sim ${s}, update ${u} of it effects ${v}, draw ${r})`).join(', ')}`);
      }
    }
} finally { await close(); }
process.exit();
