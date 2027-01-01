// The chat's commands (src/commands.ts) and the player's name (src/name.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUSTS, bust, command } from './src/commands.ts';
import { playerName } from './src/name.ts';

test('a slash at the start makes a command, anywhere else it is text', () => {
  for (const [text, is] of [['/cammy', 'cammy'], [' /Cammy ', 'cammy'], ['／cammy', 'cammy'], ['/cammy on', 'cammy'], ['/', ''], ['/dance', 'dance'],
    ['MT/ST swap', null], ['cammy', null], ['', null], ['12/30 at 8', null]]) assert.equal(command(text), is, text);
});

test('every message names the player and fits the chat, for the longest name another version allows', () => {
  assert.equal(new Set(BUSTS).size, BUSTS.length);
  for (let n = 0; n < BUSTS.length; n++) {
    const text = bust('W'.repeat(32), (n + 0.5) / BUSTS.length);
    assert.ok(text.includes('W'.repeat(32)) && !text.includes('{') && text.length <= 200, `${text.length}: ${text}`);
    assert.equal(command(text), null);
  }
  assert.ok(bust('a$&b', 0).startsWith('a$&b has'));
  assert.ok(bust('x', 0.999999).includes('x'));
});

test('a name is trimmed, at most 21 long, and never empty', () => {
  assert.equal(playerName('  Kat Example '), 'Kat Example');
  assert.equal(playerName('   '), 'Player');
  assert.equal(playerName('a'.repeat(40)).length, 21);
  assert.equal(playerName('a'.repeat(20) + ' b'), 'a'.repeat(20));
  assert.equal(playerName('a'.repeat(20) + '😀'), 'a'.repeat(20));
  assert.equal(playerName('ねこ＆犬 x_1'), 'ねこ＆犬 x_1');
});
