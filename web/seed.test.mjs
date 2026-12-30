import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Seeds } from './src/seed.ts';

test('an empty field rolls a new seed for every start, never the last one again', () => {
  const rolls = [0, 0, 0.5], seeds = new Seeds(() => rolls.shift());
  assert.equal(seeds.last = seeds.next(''), 1);
  assert.equal(seeds.last = seeds.next(' '), 500000);
});

test('a seed in the field is used every time, 0 too', () => {
  const seeds = new Seeds();
  for (const [field, seed] of [['42', 42], ['42', 42], ['0', 0], ['-3', -3]]) assert.equal(seeds.last = seeds.next(field), seed);
});

test('the same run once more, whatever the field says', () => {
  const seeds = new Seeds();
  assert.ok(seeds.next('', true) > 0);
  seeds.last = 7;
  assert.equal(seeds.next('', true), 7);
  assert.equal(seeds.next('42', true), 7);
});

test('what is no number counts as empty', () => {
  assert.equal(Seeds.pinned('abc'), null);
});
