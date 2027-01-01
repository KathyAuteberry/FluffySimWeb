// Plants each kind of file a build must not have in a copy of a clean build, and expects a refusal.
//   npm run build && node --test ship.test.mjs
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { check } from './ship.mjs';
import { inPublicVersion } from './src/offer.ts';

const root = import.meta.dirname, dist = join(root, 'dist'), box = mkdtempSync(join(tmpdir(), 'ship-')), copy = join(box, 'dist');
before(() => { for (const part of ['index.html', '404.html', 'asset-sw.js', 'licenses.txt', '_headers', 'app', 'data', 'progress']) cpSync(join(dist, part), join(copy, part), { recursive: true }); });
after(() => { rmSync(box, { recursive: true, force: true }); });

const nowhere = join(box, 'none');
function refuses(file, content, why, publicDir = nowhere) {
  const path = join(copy, file);
  mkdirSync(dirname(path), { recursive: true });
  const old = existsSync(path) ? readFileSync(path) : null;
  if (typeof content === 'function') content(path); else writeFileSync(path, content);
  try { assert.throws(() => check(copy, publicDir), why); } finally { rmSync(path); if (old) writeFileSync(path, old); }
}
const wasm = (...parts) => Buffer.concat([Buffer.from('\0asm\x01\0\0\0', 'latin1'), Buffer.alloc(5000, 7), ...parts.map((p) => Buffer.from(p, 'latin1')), Buffer.alloc(99, 7)]);

test('the clean build passes', () => { assert.ok(check(dist, join(root, 'public')).files > 100); check(copy, nowhere); });

test('folders and names outside the list', () => {
  for (const file of ['assets/sheets/Action.csv', 'assets/lines/en.json', 'assets/territory/1238/arena.glb', 'data/sheets/Status.csv', 'data/devgame.json', 'game-dev/ffxiv/0a0000.win32.dat0',
    'progress/shots/1.png', 'progress/notes.txt', 'newfolder/a.js', '_framework/FluffySim.Web.Sim.pdb', '_framework/dotnet.js.map', '_framework/x.wasm.gz']) refuses(file, 'x', /not on the list/);
  refuses('app/linked.js', (path) => symlinkSync(join(copy, 'index.html'), path), /a link/);
});

test('screenshots only of the progress page, and only as they are', () => {
  const gallery = JSON.parse(readFileSync(join(root, 'public/progress/gallery.json'), 'utf8')).flatMap((c) => c.shots.map((s) => s.file));
  assert.deepEqual(readdirSync(join(dist, 'progress/shots')).map((f) => `shots/${f}`).sort(), [...gallery].sort());
  const shot = readFileSync(join(root, 'public/progress', gallery[0]));
  refuses('progress/shots/other.webp', shot, /not in the gallery/);
  refuses(`progress/${gallery[0]}`, readFileSync(join(root, 'public/progress', gallery[1])), /not our own file/);
  refuses('app/shot.js', shot, /holds a WebP picture/);
  assert.match(readFileSync(join(dist, 'index.html'), 'utf8'), /id="progress-link" href="progress\/index.html"/);
});

test('a file larger than the host takes', () => {
  refuses('app/large.js', Buffer.alloc(25 * 1024 * 1024 + 1, 'a '), /larger than the 25 MiB/);
});

test('game formats and media under an allowed name', () => {
  const kinds = {
    'sqpack archive': 'SqPack\0\0\0\0\0\0\0\x04\0\0', sound: 'SEDBSSCF\x03\0\0\0\0\x04\x30\0', effect: 'XFVA\x10\x20\0\0reV\0', sheet: 'EXDF\0\x02\0\0',
    model: 'glTF\x02\0\0\0', music: 'OggS\0\x02\0\0\0\0\0\0\0\0', 'PNG picture': '\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0', 'WebP picture': 'RIFF\x01\x02\x03\0WEBPVP8 ',
    'JPEG picture': '\xff\xd8\xff\xe0\0\x10JFIF\0', 'packed file': 'PK\x03\x04\x14\0\0\0',
  };
  for (const [name, bytes] of Object.entries(kinds)) refuses('_framework/Inside.wasm', wasm(bytes), new RegExp(`holds a ${name}`));
  refuses('app/icon-abc.png', Buffer.from(kinds['PNG picture'], 'latin1'), /not our own icon/);
  refuses('app/picture.wasm', 'plain', /not WebAssembly/);
  refuses('app/bytes.js', Buffer.from([1, 2, 255, 254]), /not text/);
  refuses('app/packed.js', `const a = "${'QUJD'.repeat(2000)}"`, /packed into it/);
});

test('game text in the data files', () => {
  refuses('data/dump/extra.json', JSON.stringify({ id: 'x', assets: { status: [{ name: 'Some status' }] } }), /has text at .assets.status.name/);
  refuses('data/dump/extra.json', JSON.stringify({ id: 'x', assets: { vfx: ['Some status'] } }), /has text at .assets.vfx/);
  refuses('data/needs.json', JSON.stringify({ items: [['Some status', 1, '0123abcd']] }), /has text at .items/);
  refuses('data/needs.json', JSON.stringify({ recipe: { party: [{ note: 'Some status' }] } }), /has text at .recipe.party.note/);
});

test('pieces of an extraction on this computer, wherever they are', () => {
  const game = join(box, 'public'), secret = Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 7919 + (i >> 3) * 31) & 255));
  mkdirSync(join(game, 'assets/vfx'), { recursive: true }); mkdirSync(join(game, 'data/sheets'), { recursive: true });
  writeFileSync(join(game, 'assets/vfx/a.bin'), secret);
  const line = 'A made-up description that is long enough to be told apart';
  writeFileSync(join(game, 'data/sheets/Status.csv'), `#,Description\n1,${line}\n`);
  refuses('_framework/Inside.wasm', wasm(secret.subarray(1000, 3000).toString('latin1')), /holds part of assets\/vfx\/a\.bin/, game);
  refuses('_framework/Inside.wasm', wasm(Buffer.from(line, 'utf16le').toString('latin1')), /holds part of data\/sheets\/Status\.csv/, game);
  const said = '作り話のせりふで、他と見分けがつくほどには長い';
  mkdirSync(join(game, 'assets/lines'), { recursive: true });
  writeFileSync(join(game, 'assets/lines/ja.json'), JSON.stringify({ talk: { 1: said } })); writeFileSync(join(game, 'assets/lines/en.json'), JSON.stringify({ talk: { 1: 'Made up, and nobody in the game says it!' } }));
  refuses('app/text.js', `const a = "${said}"`, /holds part of assets\/lines\/ja\.json/, game);
  refuses('app/text.js', 'const a = "Made up, and nobody in the game says it!"', /holds part of assets\/lines\/en\.json/, game);
  // A path in the lists is only a name; the same file's contents beside it are not.
  const path = 'bg/ex2/05_zon_z3/common/vfx/eff/b1325deko1_u.avfx', inside = `{"path":"${path}","position":[100.25,0,99.5],"rotation":[0,0.7071,0,1]}`;
  writeFileSync(join(game, 'assets/vfx/effects.json'), `[${Array(23).fill(inside).join()}]`);
  const list = join(copy, 'data/needs.json'), kept = readFileSync(list);
  writeFileSync(list, JSON.stringify({ items: [[path, 1, '0123abcd']] })); check(copy, game); writeFileSync(list, kept);
  refuses('data/needs.json', `[${inside},${inside}]`, /holds part of assets\/vfx\/effects\.json/, game);
  refuses('app/text.js', `const a = "${line}"`, /holds part of data\/sheets\/Status\.csv/, game);
});

test('only the offered fights and what they need are listed', () => {
  const read = (file) => JSON.parse(readFileSync(join(dist, 'data', file), 'utf8'));
  const { items, common, scenarios } = read('needs.json'), whole = JSON.parse(readFileSync(join(root, 'public/data/needs.json'), 'utf8'));
  assert.ok(scenarios.length && scenarios.every(inPublicVersion));
  assert.deepEqual(scenarios.map((s) => s.id), whole.scenarios.filter(inPublicVersion).map((s) => s.id));
  // Renumbered, each still means the same items, and none is listed for nobody.
  for (const s of scenarios) assert.deepEqual(s.items.map((n) => items[n]), whole.scenarios.find((w) => w.id === s.id).items.map((n) => whole.items[n]));
  assert.deepEqual(common.map((n) => items[n]), whole.common.map((n) => whole.items[n]));
  assert.equal(new Set([...common, ...scenarios.flatMap((s) => s.items)]).size, items.length);
  const dumped = read('dump/index.json').scenarios;
  assert.deepEqual(dumped.map((s) => s.id), scenarios.map((s) => s.id));
  assert.deepEqual(readdirSync(join(dist, 'data/dump')).sort(), ['index.json', ...dumped.map((s) => s.file)].sort());
});

// With real files, where this computer has any.
test('real extracted files', { skip: !existsSync(join(root, 'public/assets')) }, () => {
  const found = {};
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) (found[e.name.split('.').pop()] ??= p); } };
  walk(join(root, 'public/assets'));
  for (const [ext, path] of Object.entries(found)) if (ext !== 'txt' && readFileSync(path).length > 400) refuses('_framework/Inside.wasm', wasm(readFileSync(path).toString('latin1')), /holds/, join(root, 'public'));
});
