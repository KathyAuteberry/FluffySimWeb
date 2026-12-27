// The dialogs around the library: getting one fight before it starts, and the list of all of them.
import { esc } from './escape';
import { OWN_FILES_ONLY } from './assets';
import { canRemember, fromInput, fromMemory, openFolder, pickAndRemember, remembered, type GameFolder } from './folder';
import { inMB, inTime, type Library } from './library';
import { onMenu } from './offer';
import { setMeta, getMeta } from './store';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

// Estimate, folder buttons, progress and outcome for whatever `wanted` names at the moment.
export class Getter {
  readonly box = el('div', { className: 'getter' });
  private readonly say = el('p', { className: 'estimate' });
  private readonly go = el('button', { type: 'button' });
  private readonly again = el('button', { type: 'button', className: 'quiet', textContent: 'Choose another folder' });
  private readonly keep = el('button', { type: 'button', className: 'quiet', textContent: 'Choose and remember the folder' });
  private readonly stop = el('button', { type: 'button', textContent: 'Stop', hidden: true });
  private readonly bar = el('progress', { max: 1, value: 0, hidden: true });
  private readonly status = el('p', { className: 'outcome' });
  private readonly input = el('input', { type: 'file', hidden: true });
  private memory = false;

  constructor(private readonly lib: Library, private readonly verb: string, private readonly wanted: () => { ids: string[]; patched: boolean }, private readonly done: (replaced: boolean) => void) {
    this.input.webkitdirectory = true;
    this.status.setAttribute('role', 'status');
    const note = el('p', { className: 'hint', textContent: canRemember()
      ? '“Choose and remember” saves picking the folder again next time. The browser refuses it for folders under Program Files, ~/.local/share and macOS’s Library; the ordinary button works for all of them.'
      : 'This browser can’t remember the folder, so it is asked for again on each visit that extracts something.' });
    this.box.append(this.say, el('div', { className: 'buttons' }, this.go, this.keep, this.again, this.stop), this.input, this.bar, this.status, note);
    this.keep.hidden = !canRemember();
    this.go.addEventListener('click', () => {
      const ready = openFolder();
      if (ready) void this.run(ready);
      else if (this.memory) { this.status.textContent = 'If the browser asks, let it read the folder.'; void fromMemory(true).then((f) => { if (f) void this.run(f); else { this.memory = false; this.show(); this.status.textContent = 'The remembered folder can’t be read any more. Please choose it again.'; } }); }
      else this.input.click();
    });
    this.again.addEventListener('click', () => this.input.click());
    this.keep.addEventListener('click', () => void pickAndRemember().then((f) => {
      if (f === 'refused') this.status.textContent = 'No folder was opened. If the browser refused it, use the ordinary button: it works for every folder.';
      else this.opened(f);
    }));
    this.input.addEventListener('change', () => { if (this.input.files?.length) void fromInput(this.input.files).then((f) => { this.input.value = ''; this.opened(f); }); });
    this.stop.addEventListener('click', () => this.lib.running?.cancel());
    void remembered().then((r) => { this.memory = r; this.show(); });
  }

  private opened(f: GameFolder | null): void {
    if (f) void this.run(f); else this.status.textContent = 'There are no game files in that folder. Pick the “game” folder inside your FINAL FANTASY XIV folder.';
  }

  private items(): number[] { const { ids, patched } = this.wanted(), l = this.lib.look(ids); return patched ? [...l.make, ...l.patched] : l.make; }

  show(): void {
    const items = this.items(), known = !!openFolder() || this.memory, busy = !!this.lib.running;
    this.say.textContent = items.length ? `${inMB(this.lib.size(items))} to keep in this browser, about ${inTime(this.lib.time(items))}.` : 'Nothing to extract.';
    this.go.textContent = known ? this.verb : `Choose the game folder, ${this.verb[0].toLowerCase()}${this.verb.slice(1)}`;
    this.go.disabled = this.keep.disabled = this.again.disabled = !items.length;
    this.go.hidden = busy;
    this.keep.hidden = busy || !canRemember() || this.memory;
    this.again.hidden = busy || !known;
    this.stop.hidden = this.bar.hidden = !busy;
    void this.lib.room().then((room) => { if (room !== null && items.length && room < this.lib.size(this.items()) * 1.05 && !this.lib.running) this.say.textContent += ` The browser has only ${inMB(room)} left.`; });
  }

  private async run(from: GameFolder): Promise<void> {
    // The folder says which version of the game is installed, and that can change what needs making.
    this.lib.now = from.version || null;
    const { ids } = this.wanted(), items = this.items();
    if (!items.length) { this.show(); this.done(false); return; }
    this.status.textContent = 'Starting the extractor…';
    this.bar.value = 0;
    const work = this.lib.extract(ids, items, from, (done, left, waiting) => {
      this.bar.value = done;
      this.status.textContent = waiting ? 'Waiting until no fight is running in any tab of this page…' : `About ${inTime(left)} left. Keep this tab open and in front.`;
    });
    // extract() marks itself running once it holds its lock.
    const shown = setInterval(() => { if (this.lib.running) this.show(); }, 200);
    const end = await work;
    clearInterval(shown);
    this.show();
    this.status.textContent = end.error ?? 'Done.';
    if (end.ok) this.done(!!end.replaced);
  }
}

function dialog(title: string, ...children: Node[]): { box: HTMLDialogElement; close: () => void } {
  const box = el('dialog', { className: 'files' }, el('h2', { textContent: title }), ...children);
  box.addEventListener('cancel', (e) => e.preventDefault());
  // The page's own keys (Enter starts, Space pauses) stay out of it.
  box.addEventListener('keydown', (e) => e.stopPropagation());
  document.body.append(box);
  box.showModal();
  return { box, close: () => { box.close(); box.remove(); } };
}

// Makes sure a fight's files are there: 'ready', 'reload' when files this page already uses were replaced, or 'no'.
export async function getFight(lib: Library, id: string): Promise<'ready' | 'reload' | 'no'> {
  await lib.refresh();
  const l = lib.look([id]), version = lib.now ?? lib.needs.game;
  if (l.state === 'here' || (l.state === 'patched' && await getMeta<string>('declined') === version)) return 'ready';
  return new Promise((resolve) => {
    const text = l.state === 'patched' ? 'The game has been updated since this fight’s files were made. The old files still work, so you can start right away; new ones show what the update changed.'
      : l.state === 'update' ? 'This page has been updated and this fight now needs files your browser doesn’t have yet. Only those are made.'
      : l.state === 'unfinished' ? 'The extraction of this fight wasn’t finished. It goes on where it stopped.'
      : 'This fight’s models, arena, effects and sounds aren’t in this browser yet. They are made from your own game, and nothing is uploaded.';
    const end = (r: 'ready' | 'reload' | 'no'): void => { lib.running?.cancel(); close(); resolve(r); };
    const getter = new Getter(lib, l.state === 'patched' ? 'Update and start' : 'Extract and start', () => ({ ids: [id], patched: l.state === 'patched' }), (replaced) => end(replaced ? 'reload' : 'ready'));
    const old = el('button', { type: 'button', textContent: 'Start with the old files', hidden: l.state !== 'patched' }), no = el('button', { type: 'button', className: 'quiet', textContent: 'Not now' });
    old.addEventListener('click', () => { void setMeta('declined', version); end('ready'); });
    no.addEventListener('click', () => end('no'));
    const { close } = dialog(lib.scenario(id)?.name ?? id, el('p', { textContent: text }), getter.box, el('div', { className: 'buttons' }, old, no));
    getter.show();
  });
}

const STATE = { here: 'here', patched: 'works, game updated since', update: 'needs an update', unfinished: 'unfinished', none: '' };

// The list of all fights. Resolves when it is closed, telling whether files this page may already use were replaced.
export async function openLibrary(lib: Library): Promise<boolean> {
  await lib.refresh();
  const picked = new Set<string>();
  let replaced = false;
  const list = el('div', { className: 'fights' }), summary = el('p', { className: 'estimate' }), said = el('p', { className: 'outcome' });
  const del = el('button', { type: 'button' }), wipe = el('button', { type: 'button', className: 'quiet', textContent: 'Delete everything' }), shut = el('button', { type: 'button', textContent: 'Close' });
  const getter = new Getter(lib, 'Extract the ticked fights', () => ({ ids: [...picked], patched: true }), (r) => { replaced ||= r; picked.clear(); draw(); });
  const fights = lib.needs.scenarios.filter((s) => onMenu(s, OWN_FILES_ONLY, null) || (!OWN_FILES_ONLY && lib.chosen.has(s.id)));
  const boxes = new Map<string, HTMLInputElement>(), states = new Map<string, HTMLElement>(), groups: [HTMLInputElement, string[]][] = [];

  const group = (name: string, ids: string[]): HTMLLabelElement => {
    const tick = el('input', { type: 'checkbox' });
    tick.addEventListener('change', () => { for (const id of ids) if (tick.checked) picked.add(id); else picked.delete(id); update(); });
    groups.push([tick, ids]);
    return el('label', {}, tick, el('b', { textContent: name }));
  };
  list.append(group('Everything', fights.map((s) => s.id)));
  for (const duty of new Set(fights.map((s) => s.duty))) {
    const own = fights.filter((s) => s.duty === duty), part = el('details', { open: own.some((s) => lib.chosen.has(s.id)) }, el('summary', { textContent: duty }), group('The whole fight', own.map((s) => s.id)));
    for (const s of own) {
      const tick = el('input', { type: 'checkbox' }), state = el('span', { className: 'state' });
      tick.addEventListener('change', () => { if (tick.checked) picked.add(s.id); else picked.delete(s.id); update(); });
      boxes.set(s.id, tick); states.set(s.id, state);
      part.append(el('label', {}, tick, el('span', { textContent: s.name }), state));
    }
    list.append(part);
  }

  const update = (): void => {
    for (const [id, tick] of boxes) tick.checked = picked.has(id);
    for (const [tick, ids] of groups) { const n = ids.filter((id) => picked.has(id)).length; tick.checked = n === ids.length; tick.indeterminate = n > 0 && n < ids.length; }
    const there = new Set([...picked].filter((id) => lib.chosen.has(id)));
    del.disabled = !there.size;
    del.textContent = there.size ? `Delete ${there.size === 1 ? 'the ticked fight' : `${there.size} ticked fights`} (frees ${inMB(lib.frees(there))})` : 'Delete the ticked fights';
    getter.show();
  };
  const draw = (): void => {
    for (const s of fights) {
      const l = lib.look([s.id]), all = inMB(lib.size(s.items));
      states.get(s.id)!.textContent = l.state === 'none' ? (l.make.length < s.items.length ? `${inMB(lib.size(l.make))} more` : all) : `${STATE[l.state]} · ${all}`;
      states.get(s.id)!.dataset.state = l.state;
    }
    const here = fights.filter((s) => lib.chosen.has(s.id)).length;
    summary.textContent = `${here} ${here === 1 ? 'fight' : 'fights'} in this browser, ${inMB(lib.stored())}. Fights share files, so together they take less than their sizes add up to.`;
    wipe.disabled = !lib.kept.size;
    update();
  };

  return new Promise((resolve) => {
    const { close } = dialog('Fights in this browser', summary, list, getter.box, el('div', { className: 'buttons' }, del, wipe, shut), said);
    const gone = (ok: boolean): void => { said.textContent = ok ? 'Deleted.' : 'Not deleted: a fight or an extraction is running in a tab of this page. Stop it first.'; if (ok) { replaced = true; picked.clear(); draw(); } };
    del.addEventListener('click', () => void lib.remove(new Set([...picked].filter((id) => lib.chosen.has(id)))).then(gone));
    let sure = false;
    wipe.addEventListener('click', () => { if (!sure) { sure = true; wipe.textContent = 'Really delete everything?'; return; } sure = false; wipe.textContent = 'Delete everything'; void lib.removeAll().then(gone); });
    shut.addEventListener('click', () => { lib.running?.cancel(); close(); resolve(replaced); });
    draw();
  });
}

// The two menus of the first page: instance and mechanic.
export function fightMenus(lib: Library, duty: HTMLSelectElement, fight: HTMLSelectElement, wanted: string | null, changed: () => void): void {
  const fights = lib.needs.scenarios.filter((s) => onMenu(s, OWN_FILES_ONLY, wanted));
  duty.innerHTML = [...new Set(fights.map((s) => s.duty))].map((d) => `<option>${esc(d)}</option>`).join('');
  const fill = (): void => { fight.innerHTML = fights.filter((s) => s.duty === duty.value).map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join(''); };
  const first = fights.find((s) => s.id === wanted) ?? fights.find((s) => lib.chosen.has(s.id)) ?? fights.find((s) => s.name.includes('Crystallize Time'));
  if (first) duty.value = first.duty;
  fill();
  if (first) fight.value = first.id;
  duty.addEventListener('change', () => { fill(); changed(); });
  fight.addEventListener('change', changed);
}
