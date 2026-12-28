// The game's texts as the page shows them (src/plain.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean, plain, timeLeft } from './src/plain.ts';

test('a plain text stays as it is, line breaks too', () => {
  for (const t of ['Damage taken is increased.', 'HP is 1.5% lower. It ends.\nAnother line.', '被ダメージが上昇した状態。', '']) assert.equal(plain(t), t);
});

test('markup leaves nothing behind', () => {
  assert.equal(plain('<UIForeground>F201F8</UIForeground>Moving\u0002H\u0003 hurts\ue03c.'), 'F201F8MovingH hurts.');
  assert.equal(plain('Damage taken is increased. '), 'Damage taken is increased.');
});

test('a sentence with a hole in it goes, the others stay', () => {
  assert.equal(plain('The next Red, , or Blue costs nothing. It ends soon.'), 'It ends soon.');
  assert.equal(plain('Potency is raised.\nNext , or  can be cast.'), 'Potency is raised.');
  assert.equal(plain('.'), '');
});

test('a name keeps its own marks', () => assert.equal(clean("Poison 'n' Pop"), "Poison 'n' Pop"));

test('time left', () => assert.deepEqual([0, -1, 0.2, 59.5, 60, 75].map(timeLeft), ['', '', '1 s left', '1 min left', '1 min left', '1 min 15 s left']));
