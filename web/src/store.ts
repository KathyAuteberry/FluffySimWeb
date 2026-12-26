// What this browser holds: the files made from the visitor's game in Cache Storage, served as /assets/… by the
// service worker, and in IndexedDB one record for each item whose files are all there.
import type { Kept, Needs } from './plan';

// The service worker (public/asset-sw.js) names the same cache.
export const ASSET_CACHE = 'fluffysim-files';
// Held together by every tab with a fight running, and alone by whoever replaces or deletes files.
export const RUN_LOCK = 'fluffysim-run';
// Held by the tab that extracts.
export const EXTRACT_LOCK = 'fluffysim-extract';

// The lists many items add lines to, and which line belongs to an item.
export const LISTS: Record<string, (id: string) => string | null> = {
  'bnpc/manifest.json': (id) => /^bnpc\/(\d+)$/.exec(id)?.[1] ?? null,
  'humans/manifest.json': (id) => /^humans\/(\d+)$/.exec(id)?.[1] ?? null,
  'bgm/manifest.json': (id) => /^bgm\/(\d+)$/.exec(id)?.[1] ?? null,
  'sounds/manifest.json': (id) => (id.endsWith('.scd') ? id : null),
  'bindpoints.json': () => null,
};

let opening: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  return opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('fluffysim', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function within<T>(store: 'items' | 'meta', mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const t = (await database()).transaction(store, mode);
  return new Promise((resolve, reject) => {
    const r = act(t.objectStore(store));
    t.oncomplete = () => resolve(r ? r.result : undefined as T);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export const keptItems = async (): Promise<Map<string, Kept>> => new Map((await within<Kept[]>('items', 'readonly', (s) => s.getAll())).map((k) => [k.id, k]));
export const keep = (items: Kept[]): Promise<void> => within<void>('items', 'readwrite', (s) => { for (const k of items) s.put(k); });
export const forget = (ids: string[]): Promise<void> => within<void>('items', 'readwrite', (s) => { for (const id of ids) s.delete(id); });

export const getMeta = <T>(key: string): Promise<T | undefined> => within<T | undefined>('meta', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const setMeta = (key: string, value: unknown): Promise<void> => within<void>('meta', 'readwrite', (s) => { s.put(value, key); });

// The fights the visitor asked for, whether or not their extraction got to its end.
export const chosenFights = async (): Promise<Set<string>> => new Set(await getMeta<string[]>('chosen') ?? []);

export const finishedFights = async (): Promise<Set<string>> => new Set(await getMeta<string[]>('finished') ?? []);

export const assetUrlOf = (file: string): string => new URL(`${import.meta.env.BASE_URL}assets/${file}`, self.location.origin).href;

// Deletes the items' records first, then their files, then their lines.
export async function drop(items: Kept[]): Promise<void> {
  await forget(items.map((k) => k.id));
  const cache = await caches.open(ASSET_CACHE), stay = new Set([...(await keptItems()).values()].flatMap((k) => k.files));
  const files = items.flatMap((k) => k.files).filter((f) => !stay.has(f));
  for (let i = 0; i < files.length; i += 200) await Promise.all(files.slice(i, i + 200).map((f) => cache.delete(assetUrlOf(f))));
  for (const [list, line] of Object.entries(LISTS)) {
    const keys = items.map((k) => line(k.id)).filter((k) => k !== null), hit = keys.length ? await cache.match(assetUrlOf(list)) : undefined;
    if (!hit) continue;
    const all = await hit.json();
    for (const k of keys) delete all[k];
    await cache.put(assetUrlOf(list), json(all));
  }
}

export const json = (value: unknown): Response => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

// Files no record speaks for: what an interrupted item left.
export async function sweep(): Promise<void> {
  const cache = await caches.open(ASSET_CACHE), known = new Set([...Object.keys(LISTS), ...[...(await keptItems()).values()].flatMap((k) => k.files)].map(assetUrlOf));
  for (const r of await cache.keys()) if (!known.has(r.url)) await cache.delete(r);
}

export async function dropEverything(): Promise<void> {
  await within<void>('items', 'readwrite', (s) => { s.clear(); });
  await setMeta('chosen', []);
  await setMeta('finished', []);
  await caches.delete(ASSET_CACHE);
}

let list: Promise<Needs | null> | undefined;
export function needsList(): Promise<Needs | null> {
  return list ??= fetch(`${import.meta.env.BASE_URL}data/needs.json`, { cache: 'no-cache' })
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null)).catch(() => null);
}

// Says to the other tabs that a fight is running here, until it isn't.
let stopRun: (() => void) | null = null;
export function fightRunning(on: boolean): void {
  if (on === !!stopRun || !navigator.locks) return;
  if (!on) { stopRun!(); stopRun = null; return; }
  const over = new Promise<void>((resolve) => { stopRun = resolve; });
  void navigator.locks.request(RUN_LOCK, { mode: 'shared' }, () => over);
}
