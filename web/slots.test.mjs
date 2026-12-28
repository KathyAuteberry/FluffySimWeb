// Where the bar's buttons stand (src/slots.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLACES, arrange, move, readPlaces } from './src/slots.ts';

const shown = (ids, places) => { const bar = arrange(ids, places); return bar.slice(0, bar.findLastIndex((x) => x) + 1).map((x) => x ?? '.').join(''); };
const ids = (s) => [...s];

test('untouched, the buttons stand in their usual order', () => assert.equal(shown(ids('abcd'), {}), 'abcd'));

test('dropped on another, two buttons change places; dropped on a free place, it leaves a gap', () => {
  const swapped = move(ids('abcd'), {}, 0, 2);
  assert.equal(shown(ids('abcd'), swapped), 'cbad');
  assert.equal(shown(ids('abcd'), move(ids('abcd'), swapped, 1, 5)), 'c.ad.b');
});

test('a drop that means nothing changes nothing', () => {
  const places = { a: 1 };
  for (const [from, to] of [[1, 1], [9, 0], [1, PLACES]]) assert.equal(move(ids('a'), places, from, to), places);
});

test('a new button takes a free place, and one that went leaves its place for when it is back', () => {
  const places = move(ids('abcd'), {}, 0, 3);
  assert.equal(shown(ids('dbca'), places), 'dbca');
  assert.equal(shown(ids('axbcd'), places), 'dbcax');
  assert.equal(shown(ids('acd'), places), 'd.ca');
  assert.equal(shown(ids('abcd'), places), 'dbca');
});

test('another job of the role keeps the shared places and fills the rest', () => {
  const warrior = move(ids('abW'), {}, 0, 2);
  assert.equal(shown(ids('abP'), warrior), 'Pba');
  const paladin = move(ids('abP'), warrior, 0, 4);
  assert.equal(shown(ids('abP'), paladin), '.ba.P');
  assert.equal(shown(ids('abW'), paladin), 'Wba');
});

test('no button is ever lost or shown twice', () => {
  assert.deepEqual(arrange(ids('abc'), { a: 1, b: 1, c: 99 }).filter(Boolean).sort(), ids('abc'));
  const many = Array.from({ length: 30 }, (_, i) => `n${i}`);
  assert.deepEqual(arrange(many, { n29: 0 }).filter(Boolean).sort(), [...many].sort());
});

test('what is stored may be anything', () => {
  for (const text of [null, '', 'null', '[]', '{"tank":7}', '{']) assert.deepEqual(readPlaces(text), {});
  assert.deepEqual(readPlaces('{"tank":{"a":2,"b":"x"}}'), { tank: { a: 2 } });
});
