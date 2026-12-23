#!/usr/bin/env node
// Self time per function from a .cpuprofile that bench.mjs --profile wrote.
import { readFileSync } from 'node:fs';
const p = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const self = new Map(p.nodes.map((n) => [n.id, 0]));
p.samples.forEach((id, i) => self.set(id, self.get(id) + (p.timeDeltas[i + 1] ?? 0) / 1000));
const byName = new Map();
let total = 0;
for (const n of p.nodes) {
  const c = n.callFrame, key = `${c.functionName || '(anonymous)'} ${c.url.split('/').pop().split('?')[0]}:${c.lineNumber + 1}`;
  byName.set(key, (byName.get(key) ?? 0) + self.get(n.id)); total += self.get(n.id);
}
const frames = Number(process.argv[3] ?? 0);
for (const [name, ms] of [...byName].sort((a, b) => b[1] - a[1]).slice(0, 45))
  console.log(`${(ms / total * 100).toFixed(1).padStart(5)}% ${ms.toFixed(0).padStart(7)} ms ${frames ? `${(ms / frames).toFixed(3)} ms/frame ` : ''} ${name}`);
