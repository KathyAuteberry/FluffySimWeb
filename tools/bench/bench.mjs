#!/usr/bin/env node
// Plays a scenario in a headless browser one fixed step at a time and reports what each frame costs.
//   node tools/bench/bench.mjs [--web web] [--size 1920x1080] [--runs 1] [--label name] [--out dir]
//     [--shots 11.7,17,24]  save those moments (seconds of sim time) as PNG; --runs 0 does only that
//     [--profile]            write a CPU profile of the first run (read it with profile.mjs)
//     [--eval expression]    play to --until, print the expression's value and stop
//     [--browser path]      or BENCH_BROWSER; a Chromium, by default Playwright's
//     [--query cam=180,43,20] [--seed 1] [--until 82] [--dt 0.0333] [--overdraw 15] [--no-gpu]
// Every run is preceded by a warm-up run that loads every asset; its own hitches are reported as "cold".
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, loaded, options } from './launch.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = options();
const web = resolve(args.web ?? join(here, '../../web'));
const [width, height] = (args.size ?? '1920x1080').split('x').map(Number);
const dt = Number(args.dt ?? 1 / 30), until = Number(args.until ?? 82), runs = Number(args.runs ?? 1), seed = Number(args.seed ?? 1);
const label = args.label ?? 'run';
const out = resolve(args.out ?? join(tmpdir(), 'fsw-bench'));
const shots = args.shots ? String(args.shots).split(',').map(Number) : [];
mkdirSync(out, { recursive: true });

const { run, send, close, origin } = await launch({ web, out, width, height, browser: args.browser });

try {
  await send('Page.navigate', { url: `${origin}/?simpage&autostart&autopilot&seed=${seed}${args.query ? `&${args.query}` : ''}` });
  await loaded(run);
  const say = (text) => process.stderr.write(`${text}\n`);
  say('loading');
  await run(`__bench.load(${dt})`);
  await run(`__bench.gpu = ${!args['no-gpu']}`);
  const info = await run('__bench.info()');
  console.log(`${info.renderer}\n${info.width}×${info.height}, ${info.samples} samples, timer query ${info.timer ? 'yes' : 'no'}`);
  if (/swiftshader|llvmpipe/i.test(info.renderer)) console.warn('WARNING: software rendering; GPU numbers mean nothing.');

  // --eval: print what an expression gives after playing to --until, instead of measuring.
  if (args.eval) {
    await run(`__bench.restart(${seed})`);
    await run(`__bench.play(${JSON.stringify({ dt, until, settle: true, detail: false, draw: false })})`);
    await run(`__bench.step(${dt})`);
    console.log(JSON.stringify(await run(String(args.eval)), null, 1));
    process.exitCode = 0;
    await close();
    process.exit();
  }

  const play = async (opts) => { await run(`__bench.play(${JSON.stringify({ dt, until, ...opts })})`); return run('__bench.rows'); };
  say('warm-up run');
  await run(`__bench.restart(${seed})`);
  const cold = await play({ settle: true, draw: runs > 0 });
  const warm = [];
  // The page's own processor time, which other programs taking the core away doesn't lengthen.
  await send('Performance.enable', { timeDomain: 'threadTicks' });
  const busy = async () => (await send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000;
  const busyPerFrame = [];
  for (let n = 0; n < runs; n++) {
    say(`run ${n + 1} of ${runs}`);
    await run(`__bench.restart(${seed})`);
    if (args.profile && n === 0) { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 250 }); await send('Profiler.start'); }
    const before = await busy();
    warm.push(await play({ detail: n === 0 }));
    busyPerFrame.push((await busy() - before) / warm[n].length);
    if (args.profile && n === 0) writeFileSync(join(out, `${label}.cpuprofile`), JSON.stringify((await send('Profiler.stop')).profile));
  }
  // Pictures and overdraw cost time of their own, so they come from a run that isn't measured.
  if (shots.length || args.overdraw) {
    await run(`__bench.restart(${seed})`);
    const extra = await play({ shots, overdrawEvery: Number(args.overdraw ?? 0), draw: !!args.overdraw });
    extra.forEach((r, i) => { if (r.overdraw && warm[0]?.[i]) warm[0][i].overdraw = r.overdraw; });
    for (const t of await run('Object.keys(__bench.shots)')) {
      const url = await run(`__bench.shots[${t}]`);
      writeFileSync(join(out, `${label}-${Number(t).toFixed(2)}.png`), Buffer.from(url.split(',')[1], 'base64'));
    }
  }

  if (args.late) for (const r of cold) for (const l of r.late) console.log(`late t=${r.t.toFixed(1)} ${l.slice(0, 260)}`);

  // --runs 0 only takes pictures.
  if (runs) {
  // The best of the runs, frame by frame: other programs share the machine and only ever add time.
  const frames = warm[0].map((row, i) => {
    const best = { ...row };
    for (const k of ['cpu', 'sim', 'update', 'vfx', 'render', 'gpu']) best[k] = Math.min(...warm.map((w) => w[i]?.[k] ?? Infinity));
    best.frame = Math.max(best.cpu, Number.isFinite(best.gpu) ? best.gpu : 0);
    return best;
  });
  writeFileSync(join(out, `${label}.json`), JSON.stringify({ label, info, seed, dt, runs, frames, cold }));
  console.log(summary(frames, cold));
  console.log(`\nprocessor time per frame, mean of each run: ${busyPerFrame.map((v) => v.toFixed(2)).join(', ')} ms`);
  }
} finally {
  await close();
}

function summary(frames, cold) {
  const f = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '—').padStart(8);
  const pick = (rows, k) => rows.map((r) => r[k]).filter(Number.isFinite).sort((a, b) => a - b);
  const line = (name, rows, k, d) => {
    const v = pick(rows, k), at = (p) => v[Math.min(v.length - 1, Math.floor(v.length * p))];
    return `${name.padEnd(22)}${f(at(0.5), d)}${f(at(0.95), d)}${f(at(0.99), d)}${f(v[v.length - 1], d)}`;
  };
  const worst = (rows, k, count) => {
    const moments = [];
    for (const r of [...rows].sort((a, b) => b[k] - a[k])) {
      if (moments.length === count) break;
      if (moments.every((m) => Math.abs(m.t - r.t) > 0.5)) moments.push(r);
    }
    return moments;
  };
  const top = (names) => Object.entries(names ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, c]) => `${n}×${c}`).join(' ');
  return [
    `\n${frames.length} frames${' '.repeat(12)}     p50     p95     p99     max`,
    line('frame (worse of two) ms', frames, 'frame'), line('  CPU ms', frames, 'cpu'), line('    sim', frames, 'sim'), line('    scene update', frames, 'update'),
    line('      effects', frames, 'vfx'), line('    render submit', frames, 'render'), line('  GPU ms', frames, 'gpu'),
    line('draw calls', frames, 'calls', 0), line('triangles', frames, 'triangles', 0), line('particles', frames, 'particles', 0), line('sprites', frames, 'sprites', 0),
    line('programs linked', frames, 'programs', 0), line('texture uploads', frames, 'textures', 0), line('buffer upload bytes', frames, 'bufferBytes', 0),
    `over 16.6 ms: ${frames.filter((r) => r.frame > 16.6).length}; over 8 ms: ${frames.filter((r) => r.frame > 8).length}`,
    `cold run: CPU max ${f(Math.max(...cold.map((r) => r.cpu))).trim()} ms, ${cold.filter((r) => r.cpu > 16.6).length} frames over 16.6 ms, ${cold.reduce((a, r) => a + r.programs, 0)} programs linked, ${cold.reduce((a, r) => a + r.textures, 0)} textures uploaded`,
    ...worst(cold, 'cpu', 6).map((r) => `  cold t=${f(r.t, 1).trim().padStart(5)}  cpu${f(r.cpu, 1)} (sim${f(r.sim, 1)} upd${f(r.update, 1)} sub${f(r.render, 1)})  programs ${r.programs}  textures ${r.textures} (${(r.texturePixels / 1e6).toFixed(1)} MP)`),
    '\nworst moments:',
    ...worst(frames, 'frame', 10).map((r) => `t=${f(r.t, 1).trim().padStart(5)}  frame${f(r.frame, 1)}  cpu${f(r.cpu, 1)} (upd${f(r.update, 1)} sub${f(r.render, 1)})  gpu${f(r.gpu, 1)}  calls ${r.calls}  particles ${r.particles}${r.overdraw ? `  overdraw ${r.overdraw.mean.toFixed(1)}` : ''}  ${top(r.names)}`),
  ].join('\n');
}
