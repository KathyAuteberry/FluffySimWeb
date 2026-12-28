// Where the page draws the player between the sim's answers (src/walk.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Walk } from './src/walk.ts';

const RUN = 6.5;
// A sim that answers `late` frames after it is asked, one question at a time, as sim.ts's worker does.
function play({ frames, dt = 1 / 144, late = () => 1, input, sim = {} }) {
  const walk = new Walk(), at = { x: 0, z: 0, rot: 0 }, out = [];
  let snapshot = { ...at }, asked = null, due = 0, owed = 0;
  for (let n = 0; n < frames; n++) {
    const i = { x: 0, z: 0, facing: NaN, ...input(n) };
    let answered = null;
    owed += dt;
    if (asked && n >= due) {
      const m = sim.move?.(n) ?? { x: asked.x * RUN * asked.dt, z: asked.z * RUN * asked.dt };
      at.x += m.x; at.z += m.z;
      if (asked.x || asked.z) at.rot = Math.atan2(asked.x, asked.z);
      answered = asked; asked = null; snapshot = { ...at };
    }
    if (!asked) { asked = { dt: owed, ...i }; due = n + late(n); owed = 0; }
    out.push({ sim: { ...snapshot }, ...walk.place(snapshot, dt, answered, [asked, ...(owed ? [{ dt: owed, ...i }] : [])], 1, false) });
  }
  return out;
}
const paces = (o, dt = 1 / 144) => o.slice(1).map((p, i) => (p.x - o[i].x) / dt);

test('a run is drawn at an even pace however unevenly the sim answers', () => {
  const o = play({ frames: 200, late: (n) => 1 + (n * 7) % 4, input: () => ({ x: 1 }) });
  for (const v of paces(o)) assert.ok(Math.abs(v - RUN) < 0.01, `pace ${v}`);
  const steps = o.slice(1).map((p, i) => p.sim.x - o[i].sim.x);
  assert.ok(steps.includes(0) && Math.max(...steps) > 2 * RUN / 144, 'the sim itself went in steps');
});

test('it starts at once, stops at once, never goes back, and stands where the sim has it', () => {
  const o = play({ frames: 120, late: () => 3, input: (n) => ({ x: n >= 10 && n < 70 ? 1 : 0 }) }), v = paces(o);
  assert.ok(Math.abs(v[9] - RUN) < 0.01);
  assert.ok(v.every((x) => x > -1e-6));
  assert.ok(v.slice(70).every((x) => Math.abs(x) < 1e-6));
  assert.ok(Math.abs(o.at(-1).x - o.at(-1).sim.x) < 1e-6);
});

test('someone held fast is not drawn walking', () => {
  const o = play({ frames: 100, late: () => 2, input: () => ({ x: 1 }), sim: { move: () => ({ x: 0, z: 0 }) } });
  assert.ok(o.every((p) => p.x < 0.15) && Math.abs(o.at(-1).x) < 0.001);
});

test('a knockback and a teleport are drawn as the sim has them', () => {
  const thrown = play({ frames: 60, input: () => ({ x: 1 }), sim: { move: () => ({ x: 0, z: 0.15 }) } });
  for (const p of thrown.slice(5)) assert.deepEqual([p.x, p.z], [p.sim.x, p.sim.z]);
  const blink = play({ frames: 60, input: () => ({}), sim: { move: (n) => ({ x: n === 30 ? 12 : 0, z: 0 }) } });
  assert.equal(blink[30].x, 12);
});

test('a turn about is drawn within a sixth of a second', () => {
  const o = play({ frames: 60, input: (n) => ({ z: n < 20 ? 1 : -1 }) });
  assert.ok(Math.abs(o[24].rot) > 0.1 && Math.abs(o[24].rot) < 1);
  assert.ok(Math.abs(Math.cos(o[20 + 24].rot) + 1) < 1e-6);
});
