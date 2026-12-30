// The page in Japanese: every text of its own, everything FluffySim says in the fights of the public version,
// and no name of the game's in the lists.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { fill, setLanguage } from './src/i18n.ts';
import { JA } from './src/ja.ts';
import { JA_SETTINGS } from './src/ja-settings.ts';
import * as sim from './src/ja-sim.ts';
import { actionName, npcName, statusName, useNames } from './src/names.ts';
import { cause, eventText, fightName, gradeTitle, hearOrder, hostText, isHostText, settingText, simText, translated, translatedHost, translatedSetting } from './src/simtext.ts';
import { HOW_TO_PASTE, PLACES } from './src/places.ts';
import { pageTexts } from './texts.mjs';

const read = (path) => { const at = join(import.meta.dirname, path); return existsSync(at) ? JSON.parse(readFileSync(at, 'utf8')) : null; };
// From this computer's extraction and from tools/texts.sh; neither is in the repository.
const names = read('public/assets/names/ja.json'), said = read('public/data/texts.json');
afterEach(() => { setLanguage('en'); useNames(null); });

const values = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();

test('every text of the page has its Japanese', () => {
  assert.deepEqual([...pageTexts()].filter(([text]) => !(text in JA) && !/^(Shift\+Key|Tab$|Space$|Enter$)/.test(text)).map(([text, from]) => `${from}: ${text}`), []);
  // Said through a variable.
  for (const text of [...Object.values(PLACES).flat().map((p) => p.name), ...Object.values(HOW_TO_PASTE)]) assert.ok(JA[text], text);
  for (const text of ['Extract and start', 'Update and start', 'Extract the ticked fights', 'here', 'unfinished', 'Running', 'Succeeded', 'Frozen']) assert.ok(JA[text], text);
});

test('a translation takes the same values as its text', () => {
  for (const [from, to] of Object.entries(JA)) assert.equal(values(to), values(from), from);
  for (const [from, to] of Object.entries({ ...sim.JA_SIM, ...JA_SETTINGS })) for (const v of values(to).split(',').filter(Boolean)) if (from !== '{role} died') assert.ok(values(from).split(',').includes(v), from);
});

test('without the game’s names, everything still says something', () => {
  setLanguage('ja');
  assert.equal(simText('Bait the last End at A: NE, 12y out'), '最後のFuture\'s End／Past\'s EndをAで誘導：北東12m');
  assert.equal(simText('A text nobody translated'), 'A text nobody translated');
  assert.equal(eventText('MeleeDpsA died: Attack Nobody Knows (no {x})'), 'D1 戦闘不能：Attack Nobody Knows（{x}なし）');
  assert.equal(actionName(1, 'Some Cast'), 'Some Cast');
  assert.equal(fightName('P3 Limit Cut'), 'P3 アルテマブラスター（サイコロ）');
});

test('the scenario settings: words of their own, lists of seats, the host’s lines', () => {
  setLanguage('ja');
  assert.equal(settingText('Fire'), '炎');
  assert.equal(settingText('MainTank + CasterDps'), 'MainTank + CasterDps');
  assert.equal(settingText("Can't happen: MT, D1 all want number 4, but only one player gets it."), '成り立たない設定：MT, D1が全員4番を選んでいますが、1人だけです。');
  assert.equal(hostText('Wind: MT Headwind, D1 Tailwind'), '風：MT 向かい風、D1 追い風');
  assert.equal(translatedSetting('A setting nobody translated'), null);
  assert.equal(translatedHost('New setting: Yes'), null);
  // FluffySim's own way of saying nothing about a list.
  for (const line of ['Slap attacks: System.Nullable`1[System.UInt32][]', 'Cone targets: AnoMech.Core.Game.Party.PartyRole[][]', 'Kefka positions: AnoMech.Scenarios.Direction[]']) assert.ok(!isHostText(line), line);
  for (const line of ['Bait role: D1', 'Number: MT 1, ST 2']) assert.ok(isHostText(line), line);
  setLanguage('en');
  assert.equal(hostText('Wind: MT Headwind'), 'Wind: MT Headwind');
});

test('in English nothing is touched', () => {
  assert.equal(simText('Stack in the middle'), 'Stack in the middle');
  assert.equal(eventText('MeleeDpsA died: Burst'), 'MeleeDpsA died: Burst');
  assert.equal(gradeTitle('North Stack'), 'North Stack');
});

test('a name that stands for two things is the one last heard with its row; a file without it falls back', () => {
  setLanguage('ja');
  useNames({ action: { 5: '技五' }, status: {}, about: {}, job: {}, duty: {}, npc: { Boss: '敵' }, word: { Twice: '技一' } });
  assert.equal(translated('Twice'), '技一');
  assert.equal(actionName(5, 'Twice'), '技五');
  assert.equal(translated('Twice'), '技五');
  assert.equal(statusName(9, 'Not There'), 'Not There');
  assert.equal(npcName('Boss'), '敵');
});

test('a grade is titled by its order, without the place', () => {
  setLanguage('ja');
  hearOrder('ToTlb3Spots', 'Go to the south edge (S, 18y out)');
  assert.equal(gradeTitle('To Tlb3 Spots'), '南の外周へ');
  assert.equal(fill('{a}{b}', { a: 1 }), '1{b}');
});

test('everything the fights of the public version say has its Japanese', { skip: !names || !said }, (t) => {
  setLanguage('ja');
  useNames(names);
  const missing = new Set(), noName = new Set();
  let texts = 0;
  const ask = (text, where) => { texts++; if (translated(text) === null) missing.add(`${where}: ${text}`); };
  for (const kind of ['order', 'press', 'cell', 'column', 'timeline', 'note', 'error']) for (const text of Object.keys(said[kind] ?? {})) ask(text, kind);
  for (const text of Object.keys(said.template)) ask(text.replaceAll('{where}', 'NE, 12y out').replaceAll('{dir}', 'NE').replaceAll('{action}', 'Sprint'), 'template');
  for (const line of Object.keys(said.event).filter((l) => !/^\[(WARN|INFO)\]/.test(l))) {
    const died = /^\w+ died: (.*)$/s.exec(line)?.[1];
    if (died === undefined) { ask(line, 'event'); continue; }
    texts++;
    // The attack's name can be one the files don't have; the reason has to be there.
    const attack = /^(.*?)(?: \(.*\))?$/s.exec(died)[1];
    for (const m of cause(died).missing) if (m === attack) noName.add(m); else missing.add(`death: ${m}`);
  }
  // The scenario settings, and what a guest is told of the host's.
  for (const kind of ['setting', 'host']) assert.ok(Object.keys(said[kind] ?? {}).length, `no ${kind} in texts.json: run tools/texts.sh again`);
  for (const text of Object.keys(said.setting)) { texts++; if (translatedSetting(text) === null) missing.add(`setting: ${text}`); }
  for (const text of Object.keys(said.host).filter(isHostText)) { texts++; if (translatedHost(text) === null) missing.add(`host: ${text}`); }
  // Named in the menu, in a cast bar, as a debuff or an enemy.
  for (const text of Object.keys(said.name ?? {})) if (fightName(text) === text) missing.add(`fight: ${text}`);
  for (const [kind, named] of [['cast', actionName], ['debuff', statusName]]) for (const text of Object.keys(said[kind] ?? {})) {
    const [, row, english] = /^(\d+) (.*)$/s.exec(text);
    if (english && named(Number(row), english) === english) noName.add(english);
  }
  for (const text of Object.keys(said.enemy ?? {})) if (npcName(text) === text) noName.add(text);
  t.diagnostic(`${texts} texts; names the game's files don't hold, in English: ${[...noName].sort().join(', ')}`);
  assert.deepEqual([...missing], []);
});

// Ordinary words and names FluffySim's own site uses, which the game has too.
const OURS = new Set([...Object.values(sim.JA_NAMES)]);
test('no name of the game’s is written into the lists', { skip: !names }, (t) => {
  const all = new Set([...Object.values(names.action), ...Object.values(names.status), ...Object.values(names.npc), ...Object.values(names.duty)].filter((n) => n.length >= 5 && !OURS.has(n)));
  const found = new Set();
  for (const text of [...Object.values(sim.JA_SIM), ...Object.values(sim.JA_FIGHTS), ...Object.values(JA_SETTINGS), ...Object.values(JA)])
    for (const n of all) if (text.replace(/\[[^\]]*\]/g, '').includes(n)) found.add(n);
  assert.deepEqual([...found].filter((n) => !WORDS.has(n)), []);
});
const WORDS = new Set(['リミットブレイク', 'ノックバック', 'スプリント', 'レーザー', 'クリスタル', 'オートアタック', 'エクサフレア', 'ズームイン']);
