#!/usr/bin/env node
// node tools/bench/compare.mjs <dir>/<labelA> <dir>/<labelB>: how far the shots of two labels differ.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const [a, b] = process.argv.slice(2);
const raw = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
const prefix = `${basename(a)}-`;
for (const f of readdirSync(dirname(a)).filter((n) => n.startsWith(prefix) && /-\d+\.\d\d\.png$/.test(n)).sort((x, y) => parseFloat(x.slice(prefix.length)) - parseFloat(y.slice(prefix.length)))) {
  const time = f.slice(prefix.length);
  const p = raw(join(dirname(a), f)), q = raw(join(dirname(b), `${basename(b)}-${time}`));
  let sum = 0, max = 0, off = 0;
  for (let i = 0; i < p.length; i += 3) {
    const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
    sum += d; if (d > max) max = d; if (d > 8) off++;
  }
  const n = p.length / 3;
  console.log(`t=${time.replace('.png', '').padStart(6)}  mean ${(sum / n).toFixed(3)}  max ${String(max).padStart(3)}  pixels off by >8: ${(off / n * 100).toFixed(3)}%`);
}
