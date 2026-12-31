// Where the page draws the player between the sim's answers (src/walk.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Steps, Walk } from './src/walk.ts';

const RUN = 6.5;
// A sim that answers `late` frames after it is asked, one question at a time, as sim.ts's worker does.
function play({ frames, dt = 1 / 144, late = () => 1, input, sim = {} }) {
  const walk = new Walk(), at = { x: 0, z: 0, rot: 0 }, out = [];
  let snapshot = { ...at }, asked = null, due = 0;
  const owed = new Steps(5);
  for (let n = 0; n < frames; n++) {
    const i = { x: 0, z: 0, facing: NaN, ...input(n) };
    let answered = null;
    owed.add({ dt, ...i });
    if (asked && n >= due) {
      const m = sim.move?.(n) ?? { x: asked.x * RUN * asked.dt, z: asked.z * RUN * asked.dt };
      at.x += m.x; at.z += m.z;
      if (!Number.isNaN(asked.facing)) at.rot = asked.facing;
      answered = asked; asked = null; snapshot = { ...at };
    }
    if (!asked) { asked = owed.take(); due = n + late(n); }
    out.push({ sim: { ...snapshot }, ...walk.place(snapshot, dt, answered, [asked, owed.sum(), { dt: 0, ...i }], 1, false) });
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

test('however slow the sim is, letting go or turning ends where the keys said, with nothing taken back', () => {
  for (const late of [1, 2, 5, 9]) for (let end = 60; end < 60 + late + 1; end++) {
    const stop = play({ frames: 120, dt: 1 / 60, late: () => late, input: (n) => ({ x: n >= 10 && n < end ? 1 : 0 }) });
    const reached = (end - 10) * RUN / 60;
    assert.ok(Math.abs(stop.at(-1).x - reached) < 1e-6, `late ${late}: ${stop.at(-1).x}, not ${reached}`);
    assert.ok(paces(stop, 1 / 60).every((v) => v > -1e-6), `late ${late}: pulled back`);
    const turn = play({ frames: 120, dt: 1 / 60, late: () => late, input: (n) => (n < end ? { x: 1 } : n < 90 ? { z: 1 } : {}) });
    assert.ok(Math.abs(turn.at(-1).x - end * RUN / 60) < 1e-6 && Math.abs(turn.at(-1).z - (90 - end) * RUN / 60) < 1e-6, `late ${late}: turn`);
    assert.ok(turn.every((p, i) => !i || p.x >= turn[i - 1].x - 1e-6), `late ${late}: pulled back in a turn`);
  }
});
