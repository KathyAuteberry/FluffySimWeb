// What a built copy offers, and what ship.mjs lets into one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPublicVersion, onMenu } from './src/offer.ts';
import { refuseWithoutSource } from './ship.mjs';

const fight = (duty, native = true) => ({ id: `${duty} ${native}`, duty, native });
const offered = [fight('Futures Rewritten'), fight('Dancing Mad'), fight("Dragonsong's Reprise"), fight('The Omega Protocol')];
const others = [fight('The Epic of Alexander'), fight('The Omega Protocol (upstream)', false), fight('Futures Rewritten (upstream)', false), fight('Dancing Mad (upstream)', false), fight('Dancing Mad', false)];

test('a built copy offers the native scenarios of four duties', () => {
  assert.deepEqual(offered.map(inPublicVersion), [true, true, true, true]);
  assert.deepEqual(others.map(inPublicVersion), [false, false, false, false, false]);
});

test('a name in the address opens nothing more in a built copy', () => {
  for (const f of others) assert.equal(onMenu(f, true, f.id), false);
});

test('development keeps every native fight, and a named older one', () => {
  assert.equal(onMenu(others[0], false, null), true);
  assert.equal(onMenu(others[1], false, null), false);
  assert.equal(onMenu(others[1], false, others[1].id), true);
});

test('a public build waits until the source repository is public; a local one is asked for by name', () => {
  const url = 'https://example.org/source';
  assert.throws(() => refuseWithoutSource('', false, true), /SOURCE_URL in web\/src\/source\.ts/);
  assert.throws(() => refuseWithoutSource(url, false, false), /FSW_SOURCE_IS_PUBLIC=1/);
  refuseWithoutSource('', true, false);
  refuseWithoutSource(url, false, true);
});
