// Which files a browser still has to make for a fight, worked out from the list the build ships
// (data/needs.json, written by tools/Extract) and from what the browser wrote down about each item it holds.
// An item is one thing the extractor makes: a boss, an arena, an effect, a sound, or the lists all fights share.

export interface NeedsScenario { id: string; duty: string; phase: string; name: string; native: boolean; items: number[] }
export interface Needs {
  // Changes with the extractor's code or its recipe, but not with the game.
  code: string;
  // The game version the fingerprints were taken from.
  game: string;
  recipe: unknown;
  // Name, bytes, and the fingerprint of the files as the reference extraction made them.
  items: [id: string, size: number, print: string][];
  common: number[];
  scenarios: NeedsScenario[];
}

// Written only once all of the item's files are stored.
export interface Kept {
  id: string;
  // The list's fingerprint, code and game version when the item was made, and the visitor's own game version.
  print: string; code: string; ref: string; game: string;
  files: string[]; size: number;
  // The visitor's game had nothing for it.
  lost?: boolean;
}

// missing: never made. changed: this page makes or needs it differently now. patched: the same recipe gives
// something else in a newer game, and the old file still works.
export type Fit = 'missing' | 'changed' | 'patched' | 'ok';

// now: the version of the visitor's game, when the page can tell.
export function fit(item: Needs['items'][number], kept: Kept | undefined, needs: Needs, now: string | null): Fit {
  if (!kept) return 'missing';
  if (kept.print !== item[2]) return kept.code === needs.code ? 'patched' : 'changed';
  if (!now || now === kept.game) return 'ok';
  // Made from the reference's version, and unchanged in the version both have now.
  if (kept.game === kept.ref && now === needs.game) return 'ok';
  return 'patched';
}

export interface Look {
  // names: only the game's names in the visitor's language are missing.
  state: 'here' | 'names' | 'patched' | 'update' | 'unfinished' | 'none';
  // Items it can't start without, and those it can: changed by a game patch only, or names.
  make: number[]; patched: number[];
}

// Of these fights together, with what all fights share. chosen: the ones asked for; finished: those whose extraction
// once got to its end, so that a gap now comes from an update.
export function look(needs: Needs, kept: ReadonlyMap<string, Kept>, scenarios: readonly NeedsScenario[], now: string | null, chosen: ReadonlySet<string>, finished: ReadonlySet<string>, language = 'en'): Look {
  const make: number[] = [], patched: number[] = [], names: number[] = [];
  for (const n of itemsOf(needs, scenarios)) {
    const id = needs.items[n][0], f = fit(needs.items[n], kept.get(id), needs, now);
    if (kind(id) === 'names') { if (f !== 'ok') names.push(n); continue; }
    if (f === 'missing' || f === 'changed') make.push(n);
    if (f === 'patched') patched.push(n);
  }
  // Every extraction brings them along, so that a later change of language needs none.
  const own = names.filter((n) => needs.items[n][0] === `names/${language}`), old = patched.length > 0;
  if (make.length) make.push(...names); else patched.push(...own);
  const asked = scenarios.filter((s) => chosen.has(s.id));
  const state = !make.length ? (old ? 'patched' : own.length ? 'names' : 'here') : !asked.length ? 'none' : asked.every((s) => finished.has(s.id)) ? 'update' : 'unfinished';
  return { state, make, patched };
}

export function itemsOf(needs: Needs, scenarios: readonly NeedsScenario[]): number[] {
  return [...new Set([...needs.common, ...scenarios.flatMap((s) => s.items)])];
}

// What deleting these fights lets go: items no other chosen fight needs.
export function freed(needs: Needs, kept: ReadonlyMap<string, Kept>, going: ReadonlySet<string>, chosen: ReadonlySet<string>): Kept[] {
  const stay = new Set(itemsOf(needs, needs.scenarios.filter((s) => chosen.has(s.id) && !going.has(s.id))).map((n) => needs.items[n][0]));
  return [...kept.values()].filter((k) => !stay.has(k.id));
}

export function kind(id: string): string {
  const ext = /\.(avfx|atex|tex|scd)$/.exec(id)?.[1];
  return ext ? (ext === 'atex' ? 'tex' : ext) : id.split('/')[0];
}

// Without these there is no fight; a missing sound, texture or translation only leaves a gap.
export const essential = (id: string): boolean => !/^(avfx|tex|scd|bgm|names|limit)$/.test(kind(id));

export const bytes = (needs: Needs, items: readonly number[]): number => items.reduce((n, i) => n + needs.items[i][1], 0);

// Seconds per item and per MB in a browser, measured on the development computer.
const COST: Record<string, [each: number, mb: number]> = {
  sheets: [1, 0], names: [6, 0], icons: [10, 0], tables: [9, 0], territory: [3, 0.35], bnpc: [0.5, 0.45], humans: [1, 0.5], limit: [0.1, 0.15], bgm: [0.2, 0], scd: [0.01, 0], avfx: [0.05, 0], tex: [0.01, 0],
};
export const seconds = (needs: Needs, items: readonly number[]): number =>
  items.reduce((t, i) => { const [id, size] = needs.items[i], [each, mb] = COST[kind(id)] ?? [0.1, 1]; return t + each + mb * size / 1e6; }, 0);
