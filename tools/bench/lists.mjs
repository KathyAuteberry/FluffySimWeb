// What a fight's list lets a visitor's browser hold, as the paths the page asks for.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const own = /^\/assets\/((bnpc|eobj)\/\d+\.glb|humans\/job_\d+\.glb|bgm\/.+\.ogg|territory\/.+|sounds\/.+\.(wav|ogg)|(vfx|bg|bgcommon|chara)\/.+\.(json|png))$/;
const shared = /^\/assets\/vfx\/(index|actions|tmb|played|sounds|loops)\.json$/;

// (scenario id) → (path) → the page asked for something the list leaves out.
export function lists(web) {
  const read = (path) => JSON.parse(readFileSync(join(web, 'public', path), 'utf8'));
  const needs = read('data/needs.json'), sounds = read('assets/sounds/manifest.json'), music = read('assets/bgm/manifest.json');
  const files = (item) => {
    const [kind, name] = item.split('/');
    if (item.endsWith('.avfx')) return [item.replace(/avfx$/, 'json')];
    if (/\.a?tex$/.test(item)) return [item.replace(/a?tex$/, 'png')];
    if (item.endsWith('.scd')) return JSON.stringify(sounds[item] ?? '').match(/[^"]+\.(wav|ogg)/g)?.map((f) => `sounds/${f}`) ?? [];
    if (kind === 'bgm') return [`bgm/${music[name]?.File}`];
    if (kind === 'humans') return [`humans/job_${name}.glb`];
    return [kind === 'bnpc' || kind === 'eobj' ? `${item}.glb` : `${item}/`];
  };
  const common = needs.common.map((i) => needs.items[i][0]);
  return (id) => {
    const items = [...common, ...needs.scenarios.find((s) => s.id === id).items.map((i) => needs.items[i][0])];
    const held = new Set(items.flatMap(files).map((f) => `/assets/${f}`)), folders = [...held].filter((f) => f.endsWith('/'));
    return (path) => own.test(path) && !shared.test(path) && !held.has(path) && !folders.some((f) => path.startsWith(f));
  };
}
