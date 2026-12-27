// The session's chat as the page keeps and words it (src/chat.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ChatLog, called, heads, hint, sends } from './src/chat.ts';

const line = (id, over = {}) => ({ id, sender: 'a', name: 'Ann', seat: 'MT', text: `line ${id}`, at: id * 1000, own: false, ...over });
const state = (over = {}) => ({ status: 'Ready', host: false, max: 200, unread: 0, first: 1, last: 1, sending: [], lost: [], others: [], ...over });
const news = (stamp, lines, over = {}, all = false) => ({ stamp, all, lines, state: state({ last: lines.at(-1)?.id ?? 0, ...over }) });
const ids = (log) => log.lines.map((l) => l.id);

test('new lines are added, and the oldest go when FluffySim drops them', () => {
  const log = new ChatLog();
  log.hear(news(1, [line(1), line(2)]));
  log.hear(news(2, [line(3)], { first: 2 }));
  assert.deepEqual(ids(log), [2, 3]);
  assert.deepEqual([log.stamp, log.newest], [2, 3]);
});

test('news without lines keeps those there are', () => {
  const log = new ChatLog();
  log.hear(news(1, [line(1, { own: true })], { sending: [1] }));
  log.hear(news(2, [], { lost: [1] }));
  assert.deepEqual(ids(log), [1]);
  assert.deepEqual(log.state.lost, [1]);
});

test('a mute replaces the lines, and its end brings the earlier ones back in their order', () => {
  const log = new ChatLog();
  log.hear(news(1, [line(1), line(2, { sender: 'b' }), line(3)]));
  log.hear(news(3, [line(2, { sender: 'b' })], { first: 2 }, true));
  assert.deepEqual(ids(log), [2]);
  log.hear(news(5, [line(1), line(2, { sender: 'b' }), line(3)], {}, true));
  assert.deepEqual(ids(log), [1, 2, 3]);
});

test('nothing of a session is left once it is over, nor in the next one', () => {
  const log = new ChatLog();
  log.hear(news(1, [line(1), line(2)]));
  log.hear(news(2, [], { status: 'NoSession', first: 0 }));
  assert.deepEqual(ids(log), []);
  const missed = new ChatLog();
  missed.hear(news(1, [line(1), line(2)]));
  missed.hear(news(2, [line(3)], { first: 3 }));
  assert.deepEqual(ids(missed), [3]);
});

test('a heading stands over a writer’s lines, again after a change of seat and after five minutes', () => {
  assert.equal(heads(undefined, line(1)), true);
  assert.equal(heads(line(1), line(2)), false);
  assert.equal(heads(line(1), line(2, { sender: 'b' })), true);
  assert.equal(heads(line(1), line(2, { seat: 'D4' })), true);
  assert.equal(heads(line(1), line(2, { at: 302_000 })), true);
  assert.equal(called(line(1)), 'MT Ann');
  assert.equal(called(line(1, { seat: null })), 'Ann');
});

test('Enter sends, but not while it confirms Japanese input or is held down', () => {
  const enter = { key: 'Enter', keyCode: 13, isComposing: false, repeat: false };
  assert.equal(sends(enter), true);
  assert.equal(sends({ ...enter, isComposing: true }), false);
  assert.equal(sends({ ...enter, keyCode: 229 }), false);
  assert.equal(sends({ ...enter, repeat: true }), false);
  assert.equal(sends({ ...enter, key: 'a' }), false);
});

test('the hint says why nothing can be sent before anything else', () => {
  assert.equal(hint(state(), 0, null).text, '');
  assert.equal(hint(state(), 160, null).text, '160/200');
  assert.deepEqual(hint(state(), 205, 'TooLong'), { text: 'Too long: 205/200', warn: true });
  assert.match(hint(state(), 5, 'TooFast').text, /Too fast/);
  assert.match(hint(state({ status: 'Disconnected' }), 5, 'Unavailable').text, /Not connected/);
  assert.match(hint(state({ status: 'HostWithoutChat' }), 0, null).text, /no chat yet/);
});

test('the chat never writes HTML, stores or logs', () => {
  const source = readFileSync(new URL('./src/chat.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|localStorage|sessionStorage|console\.|href/);
});
