// What a browser is asked to make, for each way its files can fall behind the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, freed, look } from './src/plan.ts';

const CT = { id: 'ct', items: [2, 3] }, OTHER = { id: 'other', items: [3, 4] };
const needs = (over = {}) => ({ code: 'c1', game: '2026.10', items: [['sheets', 10, 's'], ['tables', 10, 't'], ['A', 10, 'a'], ['B', 10, 'b'], ['C', 10, 'c'], ['D', 10, 'd']], common: [0, 1], scenarios: [CT, OTHER], ...over });
const kept = (n, ids, over = {}) => new Map(ids.map((i) => [n.items[i][0], { id: n.items[i][0], print: n.items[i][2], code: n.code, ref: n.game, game: '2026.10', files: [n.items[i][0]], size: 10, ...over }]));
const names = (n, list) => list.map((i) => n.items[i][0]);
const chosen = new Set(['ct']);

test('a first fight brings what all share; a second only what is its own', () => {
  const n = needs();
  assert.deepEqual(names(n, look(n, new Map(), [CT], null, new Set(), new Set()).make), ['sheets', 'tables', 'A', 'B']);
  assert.deepEqual(names(n, look(n, kept(n, [0, 1, 2, 3]), [OTHER], null, chosen, chosen).make), ['C']);
});

test('4.2.0 needs A, B; 4.2.1 also needs D: only D is asked for', () => {
  const old = needs(), now = needs({ code: 'c2', scenarios: [{ id: 'ct', items: [2, 3, 5] }, OTHER] });
  const l = look(now, kept(old, [0, 1, 2, 3]), [now.scenarios[0]], null, chosen, chosen);
  assert.equal(l.state, 'update');
  assert.deepEqual(names(now, l.make), ['D']);
});

test('a kind of file is made differently now: those files, and no others', () => {
  const old = needs(), now = needs({ code: 'c2', items: old.items.map((i) => (i[0] === 'B' ? ['B', 10, 'b2'] : i)) });
  const l = look(now, kept(old, [0, 1, 2, 3]), [CT], null, chosen, chosen);
  assert.equal(l.state, 'update');
  assert.deepEqual(names(now, l.make), ['B']);
});

test('the game was patched: an offer, never a block', () => {
  const n = needs(), have = kept(n, [0, 1, 2, 3]);
  const before = look(n, have, [CT], '2026.12', chosen, chosen);
  assert.equal(before.state, 'patched');
  assert.equal(before.make.length, 0);
  // The page has caught up, and only A came out differently.
  const now = needs({ game: '2026.12', items: n.items.map((i) => (i[0] === 'A' ? ['A', 10, 'a2'] : i)) });
  for (const version of [null, '2026.12']) {
    const l = look(now, have, [CT], version, chosen, chosen);
    assert.equal(l.state, 'patched');
    assert.deepEqual(names(now, l.patched), ['A']);
  }
});

test('made again from the newer game, it is good', () => {
  const n = needs(), again = kept(n, [0, 1, 2, 3], { game: '2026.12' });
  assert.equal(look(n, again, [CT], '2026.12', chosen, chosen).state, 'here');
  assert.equal(fit(n.items[2], again.get('A'), n, null), 'ok');
});

test('an interrupted extraction never counts, and goes on with the rest', () => {
  const n = needs(), l = look(n, kept(n, [0, 1, 2]), [CT], null, chosen, new Set());
  assert.equal(l.state, 'unfinished');
  assert.deepEqual(names(n, l.make), ['B']);
  // Also beside files that an older page made and this one still takes.
  const mixed = new Map([...kept(n, [0, 1], { code: 'c0' }), ...kept(n, [2])]);
  assert.equal(look(n, mixed, [CT], null, chosen, new Set()).state, 'unfinished');
});

test('deleting a fight leaves what another one needs', () => {
  const n = needs(), have = kept(n, [0, 1, 2, 3, 4]);
  assert.deepEqual(freed(n, have, new Set(['ct']), new Set(['ct', 'other'])).map((k) => k.id), ['A']);
});

const withNames = () => { const n = needs(); return { ...n, items: [...n.items, ['names/ja', 4, 'n']], common: [0, 1, 6] }; };

test('names in Japanese missing: offered to a page in Japanese, never a block, nothing to one in English', () => {
  const n = withNames(), have = kept(n, [0, 1, 2, 3]);
  const ja = look(n, have, [CT], null, chosen, chosen, 'ja'), en = look(n, have, [CT], null, chosen, chosen, 'en');
  assert.equal(ja.state, 'names');
  assert.deepEqual([names(n, ja.make), names(n, ja.patched)], [[], ['names/ja']]);
  assert.equal(en.state, 'here');
  assert.deepEqual([en.make, en.patched], [[], []]);
});

test('any extraction brings the names along, whatever the language', () => {
  const n = withNames();
  assert.deepEqual(names(n, look(n, new Map(), [CT], null, new Set(), new Set(), 'en').make), ['sheets', 'tables', 'A', 'B', 'names/ja']);
  assert.equal(look(n, kept(n, [0, 1, 2, 3, 6]), [CT], null, chosen, chosen, 'ja').state, 'here');
});
