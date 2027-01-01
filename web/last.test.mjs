// The fight, strategy and seat the page opens with (src/last.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastStrat, readLast } from './src/last.ts';

test('what was kept comes back, and anything broken is left out', () => {
  assert.deepEqual(readLast('{"fight":"A","strat":"Mana","role":0}'), { fight: 'A', strat: 'Mana', role: 0 });
  for (const text of [null, '', 'null', '{', '7', '"x"', '{"fight":3,"strat":null,"role":8}', '{"role":-1}', '{"role":1.5}', '{"role":"2"}']) assert.deepEqual(readLast(text), {}, String(text));
});

test('a strategy is found by its name, in its own fight only', () => {
  const last = { fight: 'A', strat: 'Mana' };
  assert.equal(lastStrat(last, { id: 'A', strats: ['Elemental', 'Mana'] }), 1);
  assert.equal(lastStrat(last, { id: 'B', strats: ['Mana'] }), undefined);
  assert.equal(lastStrat(last, { id: 'A', strats: ['Elemental'] }), undefined);
  assert.equal(lastStrat(last, undefined), undefined);
  assert.equal(lastStrat({}, { id: 'A', strats: ['Mana'] }), undefined);
});
