import { GENERAL, reserved, type Keys } from './keys';
import { esc } from './escape';

// Key binding by pointing, as in World of Warcraft: hover a button and press the key it should have.
// Anything with data-bind can be pointed at: the hotbar, the toolbar and this panel's own tiles.
export class KeyBinder {
  private readonly panel = document.getElementById('binding')!;
  private readonly note: HTMLElement;
  private readonly tiles: HTMLElement;
  private over: HTMLElement | null = null;
  // `name` words a hotbar button's id; `opened` hears the mode begin and end.
  constructor(private readonly keys: Keys, private readonly name: (id: string) => string | null, private readonly barOf: () => string, private readonly opened: (open: boolean) => void, resetPlaces: () => void) {
    this.panel.innerHTML = `<h2>Set your keys and your bar</h2>
      <p>Point at a button below, on your bar or in here, and press the key you want. Ctrl, Alt and Shift work with it, and so do the mouse’s extra buttons.
        <b>Right-click</b> or <b>Delete</b> takes a key away. <b>Esc</b> or Done closes this.</p>
      <p>To rearrange the bar, <b>drag</b> a button onto another one or onto a free place. It keeps its key.</p>
      <div class="tiles"></div><p class="note" role="status"></p>
      <div class="buttons"><button type="button" data-do="bar"></button><button type="button" data-do="places"></button><button type="button" data-do="all">Reset all keys</button><button type="button" data-do="done" class="main">Done</button></div>`;
    this.note = this.panel.querySelector('.note')!;
    this.tiles = this.panel.querySelector('.tiles')!;
    this.panel.addEventListener('click', (e) => {
      const what = (e.target as HTMLElement).dataset.do;
      if (what === 'done') this.close();
      if (what === 'bar') { keys.resetBar(); this.say(`The ${this.barOf()} bar has its usual keys again.`); }
      if (what === 'places') { resetPlaces(); this.say('The bar’s buttons are in their usual places again.'); }
      if (what === 'all') { keys.resetAll(); this.say('Every key is as it was at first, for all jobs.'); }
    });
    document.addEventListener('pointerover', (e) => { if (this.open) this.point((e.target as HTMLElement).closest<HTMLElement>('[data-bind]')); });
    document.addEventListener('contextmenu', (e) => {
      const el = this.open ? (e.target as HTMLElement).closest<HTMLElement>('[data-bind]') : null;
      if (el) { e.preventDefault(); this.clear(el.dataset.bind!); }
    });
    keys.listen(() => { if (this.open) this.draw(); });
  }

  get open(): boolean { return !this.panel.hidden; }

  toggle(): void { if (this.open) this.close(); else this.show(); }

  private show(): void {
    this.panel.hidden = false;
    document.body.classList.add('binding');
    this.keys.letGo();
    this.keys.capture = (key, e) => this.hear(key, e);
    this.say('');
    this.draw();
    this.opened(true);
  }

  close(): void {
    if (!this.open) return;
    this.panel.hidden = true;
    document.body.classList.remove('binding');
    this.point(null);
    this.keys.capture = null;
    this.opened(false);
  }

  private point(el: HTMLElement | null): void {
    if (el === this.over) return;
    this.over?.classList.remove('pointed');
    this.over = el;
    el?.classList.add('pointed');
  }

  private hear(key: string | null, e: KeyboardEvent | PointerEvent): void {
    if ('code' in e && e.code === 'Escape') { this.close(); return; }
    if (!key || 'repeat' in e && e.repeat) return;
    const id = this.over?.dataset.bind;
    if (!id) { this.say('Point at a button first, then press its key.'); return; }
    if (key === 'Delete') { this.clear(id); return; }
    const kept = reserved(key);
    if (kept) { this.say(`${this.keys.label(key)} can’t be used. ${kept}`, true); return; }
    const before = this.keys.bind(id, key), mine = this.title(id);
    if (before) this.say(`${this.keys.label(key)} is now ${mine}. It was ${this.title(before)}, which has no key any more.`, true);
    else this.say(`${this.keys.label(key)} is now ${mine}.`);
  }

  private clear(id: string): void {
    const key = this.keys.keyOf(id);
    if (key) this.keys.clear(id);
    this.say(key ? `${this.title(id)} has no key now. It was ${this.keys.label(key)}.` : `${this.title(id)} has no key.`);
  }

  private title(id: string): string {
    const g = GENERAL.find((x) => x.id === id);
    return `“${g ? (g.group === 'Camera' ? `Camera: ${g.label}` : g.label) : this.name(id) ?? 'another button'}”`;
  }

  say(text: string, warn = false): void { this.note.textContent = text; this.note.classList.toggle('warn', warn); }

  private draw(): void {
    this.panel.querySelector('[data-do=bar]')!.textContent = `Reset the ${this.barOf()} keys`;
    this.panel.querySelector('[data-do=places]')!.textContent = 'Reset the bar’s places';
    this.tiles.innerHTML = [...new Set(GENERAL.map((g) => g.group))].map((group) => `<div><h3>${group}</h3>${GENERAL.filter((g) => g.group === group).map((g) =>
      `<div class="tile" data-bind="${g.id}"><span>${esc(g.label)}</span><kbd>${esc(this.keys.label(this.keys.keyOf(g.id)) || '—')}</kbd></div>`).join('')}</div>`).join('');
    // Drawn anew: the tile under the pointer is another element now.
    const id = this.over?.dataset.bind;
    if (id && !this.over!.isConnected) { this.over = null; this.point(this.tiles.querySelector(`[data-bind="${id}"]`)); }
  }
}
