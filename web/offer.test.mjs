// What a built copy offers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPublicVersion, onMenu } from './src/offer.ts';

const fight = (duty, native = true) => ({ id: `${duty} ${native}`, duty, native });
const offered = [fight('Futures Rewritten'), fight('Dancing Mad')];
const others = [fight('The Omega Protocol'), fight('Futures Rewritten (upstream)', false), fight('Dancing Mad (upstream)', false), fight('Dancing Mad', false)];

test('a built copy offers the native scenarios of two duties', () => {
  assert.deepEqual(offered.map(inPublicVersion), [true, true]);
  assert.deepEqual(others.map(inPublicVersion), [false, false, false, false]);
});

test('a name in the address opens nothing more in a built copy', () => {
  for (const f of others) assert.equal(onMenu(f, true, f.id), false);
});

test('development keeps every native fight, and a named older one', () => {
  assert.equal(onMenu(others[0], false, null), true);
  assert.equal(onMenu(others[1], false, null), false);
  assert.equal(onMenu(others[1], false, others[1].id), true);
});
