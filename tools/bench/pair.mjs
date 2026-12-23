#!/usr/bin/env node
// Puts shots that bench.mjs saved next to the same moments of a game recording, one row per moment:
//   node tools/bench/pair.mjs --video game.mp4 --offset 8.45 --at 11.7,17.2 --out pairs.webp <dir>/<label> [<dir>/<label>…]
//     [--width 860] [--crop w:h:x:y]
// `offset`: the recording's time minus the sim's. The game comes first, then each label in turn.
import { spawnSync } from 'node:child_process';

const args = {}, labels = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[++i]; else labels.push(a);
}
const times = args.at.split(',').map(Number), offset = Number(args.offset), width = args.width ?? 860;
const inputs = [], tiles = [];
for (const t of times) {
  inputs.push('-ss', String(t + offset), '-i', args.video);
  for (const l of labels) inputs.push('-i', `${l}-${t.toFixed(2)}.png`);
}
const columns = labels.length + 1, count = columns * times.length;
const crop = args.crop ? `crop=${args.crop},` : '';
const steps = Array.from({ length: count }, (_, i) => `[${i}:v]${crop}scale=${width}:-2,setsar=1,format=rgb24,trim=end_frame=1,setpts=0[v${i}]`);
for (let i = 0; i < count; i++) tiles.push(`${i % columns ? Array(i % columns).fill('w0').join('+') : '0'}_${i >= columns ? Array(Math.floor(i / columns)).fill('h0').join('+') : '0'}`);
steps.push(count > 1 ? `${tiles.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${count}:layout=${tiles.join('|')}[out]` : '[v0]null[out]');
const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', steps.join(';'), '-map', '[out]', '-frames:v', '1', '-quality', '88', args.out], { stdio: 'inherit' });
process.exit(r.status ?? 1);
