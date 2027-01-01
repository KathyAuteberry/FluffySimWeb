// What bosses say: from the visitor's own game, in the page's language, and nothing where a row is missing.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setLanguage } from './src/i18n.ts';
import { lineText, loadNames, speakerName, yellStays } from './src/names.ts';
import { fit } from './src/plan.ts';

const files = {
  'lines/en.json': { talk: { 7: '<beep> Made-up line\n\ue03cin two rows.\u0002' }, yell: { 3: 'A yell!' }, stays: { 3: 6.5 }, name: { 9: 'made-up boss' } },
  'lines/ja.json': { talk: { 7: '作り話のせりふ。' }, yell: {}, stays: {}, name: { 9: '作り話のボス' } },
  'names/ja.json': { action: {}, status: {}, about: {}, job: {}, duty: {}, npc: {}, word: {} },
};
let here = files;
globalThis.fetch = async (url) => { const found = Object.entries(here).find(([name]) => url.endsWith(`assets/${name}`)); return new Response(found ? JSON.stringify(found[1]) : '<!doctype html>', { headers: { 'content-type': found ? 'application/json' : 'text/html' } }); };
const speak = async (language) => { setLanguage(language); await loadNames(); };
afterEach(async () => { here = files; await speak('en'); });

test('a line and its speaker in both languages, without the signs only the game’s font has', async () => {
  await speak('en');
  assert.deepEqual([speakerName(9), lineText('talk', 7), lineText('yell', 3), yellStays(3)], ['Made-up boss', '<beep> Made-up line\nin two rows.', 'A yell!', 6.5]);
  await speak('ja');
  assert.deepEqual([speakerName(9), lineText('talk', 7)], ['作り話のボス', '作り話のせりふ。']);
});

test('a missing row says nothing, and so do files made before there were lines', async () => {
  await speak('ja');
  assert.deepEqual([lineText('yell', 3), lineText('talk', 8), speakerName(1)], ['', '', '']);
  here = {};
  for (const language of ['en', 'ja']) { await speak(language); assert.equal(lineText('talk', 7), ''); }
});

test('files from before are made again', () => {
  const needs = { code: 'new', game: '1' }, kept = { print: 'before', code: 'old', ref: '1', game: '1' };
  for (const id of ['sheets', 'names/ja']) assert.equal(fit([id, 1, 'now'], kept, needs, '1'), 'changed');
});
