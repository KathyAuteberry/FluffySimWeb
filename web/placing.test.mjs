// Actions placed on the ground (src/placing.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Placing, held } from './src/placing.ts';

const me = { x: 100, z: 100 }, far = { x: 100, z: 50 }, near = { x: 103, z: 104 }, ground = { range: 25, radius: 15 };
const start = () => { const used = []; return { used, placing: new Placing((button, spot) => used.push([button, spot])) }; };

test('within its range a circle stands under the pointer, beyond it at the edge in the same direction', () => {
  assert.deepEqual(held(me, near, 25), near);
  assert.deepEqual(held(me, far, 25), { x: 100, z: 75 });
  assert.deepEqual(held(me, { x: 130, z: 140 }, 25), { x: 115, z: 120 });
  assert.deepEqual(held(me, me, 0), me);
});

test('the same button again places it where a click would', () => {
  const a = start(), b = start();
  for (const s of [a, b]) { assert.ok(s.placing.press(7, ground, me, near)); assert.deepEqual(s.used, []); }
  a.placing.press(7, ground, me, far); b.placing.confirm(me, far);
  assert.deepEqual(a.used, [[7, { x: 100, z: 75 }]]);
  assert.deepEqual(a.used, b.used);
  assert.equal(a.placing.active, false);
});

test('it goes by where the player is when it is placed', () => {
  const { used, placing } = start();
  placing.press(7, ground, me, far); placing.confirm({ x: 100, z: 60 }, far);
  assert.deepEqual(used, [[7, far]]);
});

test('cancelled, nothing is used, and a cancel without a circle is left to others', () => {
  const { used, placing } = start();
  placing.press(7, ground, me, near);
  assert.equal(placing.cancel(), true);
  assert.equal(placing.cancel(), false);
  assert.equal(placing.confirm(me, near), false);
  assert.deepEqual(used, []);
});

test('a left click places it; a right click or Esc takes it away and uses nothing', () => {
  const { used, placing } = start();
  placing.press(7, ground, me, near);
  assert.equal(placing.click(1, me, near), false);
  assert.equal(placing.key('KeyW'), false);
  assert.equal(placing.active, true);
  assert.equal(placing.click(2, me, near), true);
  assert.equal(placing.active, false);
  placing.press(7, ground, me, near);
  assert.equal(placing.key('Escape'), true);
  assert.equal(placing.active, false);
  assert.deepEqual(used, []);
  placing.press(7, ground, me, near);
  assert.equal(placing.click(0, me, far), true);
  assert.deepEqual(used, [[7, { x: 100, z: 75 }]]);
  for (const act of [() => placing.click(0, me, near), () => placing.click(2, me, near), () => placing.key('Escape')]) assert.equal(act(), false);
});

test('another action while aiming ends the aiming and goes off as usual', () => {
  const { used, placing } = start();
  placing.press(7, ground, me, near);
  // false: the page uses it itself, as without a circle.
  assert.equal(placing.press(9, null, me, near), false);
  assert.equal(placing.active, false);
  assert.equal(placing.confirm(me, near), false);
  assert.deepEqual(used, []);
});

test('another ground action brings its own circle', () => {
  const { used, placing } = start();
  placing.press(7, ground, me, near);
  assert.equal(placing.press(8, { range: 30, radius: 5 }, me, near), true);
  assert.equal(placing.button, 8);
  assert.deepEqual(placing.ground, { range: 30, radius: 5 });
  assert.deepEqual(used, []);
});
