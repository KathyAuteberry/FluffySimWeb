import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pace } from './src/pace.ts';

test('percent and time left follow a steady pace', () => {
  let part = 0;
  const pace = new Pace(() => part);
  assert.deepEqual(pace.look(0), { percent: 0, seconds: null });
  part = 0.1; assert.deepEqual(pace.look(1000), { percent: 10, seconds: null }, 'too early to say');
  part = 0.2; assert.deepEqual(pace.look(2000), { percent: 20, seconds: 8 });
  part = 0.9; assert.equal(pace.look(9000).seconds, 1);
});

test('a slow start is forgotten', () => {
  let part = 0;
  const pace = new Pace(() => part);
  for (let s = 0; s <= 10; s++) { part = s * 0.01; pace.look(s * 1000); }
  for (let s = 11; s <= 16; s++) { part += 0.1; pace.look(s * 1000); }
  assert.equal(pace.look(16000).seconds, 3);
});

test('never back, never done, silent when nobody can tell', () => {
  let part = 0.5;
  const pace = new Pace(() => part);
  pace.look(0); part = 0.3;
  assert.deepEqual(pace.look(3000), { percent: 50, seconds: null });
  part = 1; assert.deepEqual(pace.look(4000), { percent: 99, seconds: null });
  part = null; assert.equal(pace.look(5000), null);
});
