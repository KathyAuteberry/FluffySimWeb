import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fightNamed, linkTo, readLink, slug } from './src/links.ts';

const SEATS = ['MT', 'ST', 'H1', 'H2', 'D1', 'D2', 'D3', 'D4'];
const fru = { id: 'Futures Rewritten (Ultimate) — P4 Crystallize Time', duty: 'Futures Rewritten (Ultimate)', native: true, strats: ['Mana', 'Elemental – Kanabin (PF)'] };
const dmu = { id: 'Dancing Mad (Ultimate) — P3 Black Hole', duty: 'Dancing Mad (Ultimate)', native: true, strats: ['TLB3'] };
const old = { ...fru, native: false, id: 'Futures Rewritten — P4 Crystallize Time' };
const fights = [old, fru, dmu];
const open = (link) => new URL(link).searchParams;

test('a link brings back what it was made from', () => {
  const link = linkTo('https://example.org/', [fru, dmu], { fight: fru, strat: 1, seat: 'D1', seed: '1234', set: { 'your-debuff': 'red-ice', 'hp': '-0.5' } });
  assert.equal(link, 'https://example.org/?scenario=futures-rewritten-p4-crystallize-time&strat=elemental-kanabin-pf&seat=D1&seed=1234&set=your-debuff.red-ice~hp.-0.5');
  assert.equal(fightNamed(open(link), fights), fru.id);
  assert.deepEqual(readLink(open(link), fru, SEATS), { strat: 1, role: 4, seed: '1234', set: { 'your-debuff': 'red-ice', hp: '-0.5' }, notes: [] });
});

test('the settings of the plugin’s own button pass through as they are', () => {
  assert.equal(readLink(new URLSearchParams('own=eyJTYWZlQXhpcyI6MX0'), fru, SEATS).own, 'eyJTYWZlQXhpcyI6MX0');
  assert.equal(readLink(new URLSearchParams('own=abc'), undefined, SEATS).own, undefined);
});

test('it says no more than was chosen, and never starts a run', () => {
  assert.equal(linkTo('https://example.org/', [fru, dmu], { fight: dmu, strat: 0, seed: '', set: {} }), 'https://example.org/?scenario=dancing-mad-p3-black-hole');
});

test('two fights of one name are told apart', () => {
  assert.equal(fightNamed(open(linkTo('https://example.org/', fights, { fight: old, strat: 0 })), fights), old.id);
});

test('the older addresses still work', () => {
  const p = new URLSearchParams({ scenario: fru.id, strat: '1', role: '7', seed: '7' });
  assert.equal(fightNamed(p, fights), fru.id);
  assert.deepEqual(readLink(p, fru, SEATS), { strat: 1, role: 7, seed: '7', notes: [] });
});

test('a duty alone opens its first fight', () => {
  assert.equal(fightNamed(new URLSearchParams('duty=dancing-mad'), fights), dmu.id);
});

test('what means nothing here is left out and said', () => {
  assert.equal(fightNamed(new URLSearchParams('scenario=no-such-fight'), fights), undefined);
  const found = readLink(new URLSearchParams('strat=codcar&seat=X9&seed=abc&set=~~.x~y.~a.b'), fru, SEATS);
  assert.equal(found.notes.length, 3);
  assert.deepEqual([found.strat, found.role, found.seed, found.set], [undefined, undefined, undefined, { a: 'b' }]);
  assert.equal(readLink(new URLSearchParams('strat=9&role=8'), fru, SEATS).notes.length, 2);
});

test('every fight on offer has a short name of its own', { skip: !existsSync(new URL('./public/data/needs.json', import.meta.url)) && 'no extracted list' }, () => {
  const { scenarios } = JSON.parse(readFileSync(new URL('./public/data/needs.json', import.meta.url), 'utf8')), native = scenarios.filter((s) => s.native);
  assert.ok(native.length > 0);
  for (const f of native) {
    const link = linkTo('https://example.org/', native, { fight: f, strat: 0 });
    assert.equal(fightNamed(open(link), scenarios), f.id);
    assert.ok(!link.includes('%'), link);
  }
  assert.equal(slug('Mirror, Mirror'), 'mirror-mirror');
});
