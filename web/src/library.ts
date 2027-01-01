// What this browser can play, and the extraction that adds to it.
import { OWN_FILES_ONLY } from './assets';
import { UNREADABLE, type ExtractMessage, type ExtractRequest } from './extract-types';
import { language, t } from './i18n';
import { closeFolder, fromMemory, openFolder, type GameFolder } from './folder';
import { bytes, essential, freed, itemsOf, look, seconds, type Kept, type Look, type Needs, type NeedsScenario } from './plan';
import { ASSET_CACHE, EXTRACT_LOCK, RUN_LOCK, chosenFights, drop, dropEverything, finishedFights, getMeta, keptItems, needsList, setMeta, sweep } from './store';

export type Trouble = 'insecure' | 'unsupported' | 'nolist';
export interface Outcome { ok: boolean; error?: string; replaced?: boolean }

export class Library {
  needs!: Needs;
  kept = new Map<string, Kept>();
  chosen = new Set<string>();
  finished = new Set<string>();
  // The version of the visitor's game, once a folder is open.
  now: string | null = null;
  // How this computer compares with the times in plan.ts.
  private pace = 1;
  running: { cancel(): void } | null = null;

  static async open(): Promise<Library | Trouble> {
    if (!isSecureContext || !('caches' in self)) return 'insecure';
    if (!('webkitdirectory' in document.createElement('input'))) return 'unsupported';
    const lib = new Library(), needs = await needsList();
    if (!needs) return 'nolist';
    lib.needs = needs;
    // Kept by versions of the page that extracted every fight in one go.
    void caches.delete('fluffysim-assets');
    lib.pace = await getMeta<number>('pace') ?? 1;
    await lib.refresh();
    if (lib.kept.size) lib.now = (await fromMemory(false))?.version || null;
    return lib;
  }

  async refresh(): Promise<void> { [this.kept, this.chosen, this.finished] = await Promise.all([keptItems(), chosenFights(), finishedFights()]); }

  scenario(id: string): NeedsScenario | undefined { return this.needs.scenarios.find((s) => s.id === id); }

  look(ids: readonly string[]): Look { return look(this.needs, this.kept, ids.map((id) => this.scenario(id)).filter((s) => !!s), this.now, this.chosen, this.finished, language()); }

  // Nothing is asked of a fight the list doesn't know: the page then shows what it has.
  ready(id: string): boolean { return !this.look([id]).make.length; }

  size(items: readonly number[]): number { return bytes(this.needs, items); }
  time(items: readonly number[]): number { return 6 + seconds(this.needs, items) * this.pace; }
  all(ids: readonly string[]): number[] { return itemsOf(this.needs, ids.map((id) => this.scenario(id)).filter((s) => !!s)); }

  // Makes these items out of an opened folder. What is done stays done, however it ends.
  async extract(ids: readonly string[], items: readonly number[], from: GameFolder, progress: (done: number, left: number, waiting: boolean) => void): Promise<Outcome> {
    if (this.running) return { ok: false, error: t('An extraction is already running.') };
    return await navigator.locks.request(EXTRACT_LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) return { ok: false, error: t('Another tab of this page is extracting. Wait for it, or close it.') };
      await this.refresh();
      // Asks the browser not to throw the files away when the disk runs low.
      void navigator.storage?.persist?.();
      await setMeta('chosen', [...new Set([...this.chosen, ...ids])]);
      this.now = from.version || null;
      const names = items.map((n) => this.needs.items[n]), replaced = names.some(([id]) => this.kept.has(id));
      const job: ExtractRequest = {
        files: from.files, recipe: this.needs.recipe, items: names.map(([id]) => ({ id, replaces: this.kept.has(id) })),
        prints: Object.fromEntries(names.map(([id, , print]) => [id, print])), code: this.needs.code, ref: this.needs.game, game: from.version,
      };
      const numbers = new Map(names.map(([id], i) => [id, items[i]])), whole = seconds(this.needs, items), lost: string[] = [];
      let left = whole, waiting = false, began = 0;
      // The estimate comes from one computer, so what this one has shown soon counts for more.
      const paceNow = (): number => {
        const done = whole - left;
        return began && done > 20 ? (this.pace * 60 + (performance.now() - began) / 1000) / (60 + done) : this.pace;
      };
      const run = (job: ExtractRequest) => new Promise<Extract<ExtractMessage, { kind: 'done' }> | null>((resolve) => {
        const worker = new Worker(new URL('./extract-worker.ts', import.meta.url), { type: 'module' });
        const finish = (m: Extract<ExtractMessage, { kind: 'done' }> | null): void => { worker.terminate(); resolve(m); };
        this.running = { cancel: () => finish(null) };
        worker.onerror = (e) => finish({ kind: 'done', error: e.message || 'the extractor stopped', failed: [] });
        worker.onmessage = ({ data: m }: MessageEvent<ExtractMessage>) => {
          if (m.kind === 'done') { finish(m); return; }
          if (m.kind === 'log') console.debug(m.line);
          if (m.kind === 'waiting') waiting = m.on;
          if (m.kind === 'kept') {
            began ||= performance.now();
            for (const k of m.items) { left -= seconds(this.needs, [numbers.get(k.id)!]); if (k.lost) lost.push(k.id); }
          }
          progress(1 - left / Math.max(whole, 0.01), Math.max(0, left * paceNow()), waiting);
        };
        worker.postMessage(job);
      });
      let end = await run(job), at = 0;
      const failed = [...end?.failed ?? []];
      while (end?.rest !== undefined && !end.error) {
        at += end.rest;
        end = await run({ ...job, items: job.items.slice(at) });
        failed.push(...end?.failed ?? []);
      }
      if (end) end = { ...end, failed };
      this.running = null;
      if (began && whole - left > 20) await setMeta('pace', this.pace = Math.min(10, Math.max(0.1, (performance.now() - began) / 1000 / (whole - left))));
      const outcome = await this.outcome(end, lost, names.length);
      if (outcome.ok) await setMeta('finished', [...new Set([...this.finished, ...ids])]);
      else await sweep();
      await this.refresh();
      return { ...outcome, replaced };
    });
  }

  private async outcome(end: Extract<ExtractMessage, { kind: 'done' }> | null, lost: string[], count: number): Promise<Outcome> {
    if (!end) return { ok: false, error: t('Stopped. What was finished is kept; the rest can follow later.') };
    if (end.full) return { ok: false, error: t('This browser has no room left for the files. What was finished is kept. Free some disk space or delete other fights, then go on.') };
    if (/NotReadable|NotFoundError/.test(end.error)) { closeFolder(); return { ok: false, error: t('The game’s files changed or went away while they were read. Close the game’s updater and choose the folder again.') }; }
    if (end.error.startsWith(UNREADABLE)) { console.error(end.error); closeFolder(); return { ok: false, error: t('The game files in that folder can’t be opened. If the game is still being installed or updated, wait for that and choose the folder again.') }; }
    if (end.error) { console.error(end.error); return { ok: false, error: t('The extraction stopped: {why}. What was finished is kept.', { why: end.error.split('\n')[0] }) }; }
    // A few sounds a newer game no longer has are no loss. Many mean a folder that isn't whole.
    if (end.failed.length || (lost.length > 5 && lost.length > count / 20)) {
      closeFolder();
      const kept = await keptItems();
      await drop(lost.map((id) => kept.get(id)!));
      return { ok: false, error: t(end.failed.length ? 'The game folder seems incomplete: {n} things could not be made from it, such as {some}.' : 'The game folder seems incomplete: {n} things could not be made from it.', { n: end.failed.length + lost.length, some: end.failed.slice(0, 3).join(', ') }) };
    }
    return { ok: true };
  }

  // Bytes the browser would still take, when it says.
  async room(): Promise<number | null> {
    const e = await navigator.storage?.estimate?.().catch(() => null);
    return e?.quota !== undefined && e.usage !== undefined ? e.quota - e.usage : null;
  }

  frees(ids: ReadonlySet<string>): number { return freed(this.needs, this.kept, ids, this.chosen).reduce((n, k) => n + k.size, 0); }
  stored(): number { return [...this.kept.values()].reduce((n, k) => n + k.size, 0); }

  // False while a fight runs or something is being extracted, here or in another tab.
  async remove(ids: ReadonlySet<string>): Promise<boolean> {
    return this.quietly(async () => {
      await this.refresh();
      const going = freed(this.needs, this.kept, ids, this.chosen);
      await setMeta('chosen', [...this.chosen].filter((id) => !ids.has(id)));
      await setMeta('finished', [...this.finished].filter((id) => !ids.has(id)));
      await drop(going);
      await this.refresh();
    });
  }

  removeAll(): Promise<boolean> { return this.quietly(async () => { await dropEverything(); await this.refresh(); }); }

  private quietly(act: () => Promise<void>): Promise<boolean> {
    return navigator.locks.request(EXTRACT_LOCK, { ifAvailable: true }, (mine) => !!mine
      && navigator.locks.request(RUN_LOCK, { ifAvailable: true }, async (lock) => { if (!lock) return false; await act(); return true; }));
  }
}

// Whether the browser's own files are all this page has.
export const gated = OWN_FILES_ONLY;
export { ASSET_CACHE, essential, openFolder };

export const inMB = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
export const inTime = (s: number): string => (s < 50 ? t('{n} seconds', { n: Math.max(5, Math.ceil(s / 10) * 10) }) : s < 90 ? t('1 minute') : s < 5400 ? t('{n} minutes', { n: Math.round(s / 60) }) : t('{n} hours', { n: (s / 3600).toFixed(1) }));
