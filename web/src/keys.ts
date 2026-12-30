// The player's keys: what each is for, saved in this browser. The hotbar's belong to the job, the rest
// to every job. A key is written "Ctrl+Alt+Shift+KeyQ", by where it sits on the board (KeyboardEvent.code),
// or "Mouse4" for a mouse button.
import { t } from './i18n';

const STORE = 'fsw.keys';

export interface General { id: string; label: string; group: string; keys: string[] }
export const GENERAL: General[] = [
  { id: 'move.forward', label: 'Forward', group: 'Movement', keys: ['KeyW'] },
  { id: 'move.back', label: 'Back', group: 'Movement', keys: ['KeyS'] },
  { id: 'move.left', label: 'Left / turn left', group: 'Movement', keys: ['KeyA'] },
  { id: 'move.right', label: 'Right / turn right', group: 'Movement', keys: ['KeyD'] },
  { id: 'strafe.left', label: 'Strafe left', group: 'Movement', keys: ['KeyQ'] },
  { id: 'strafe.right', label: 'Strafe right', group: 'Movement', keys: ['KeyE'] },
  { id: 'camera.left', label: 'Turn left', group: 'Camera', keys: ['ArrowLeft'] },
  { id: 'camera.right', label: 'Turn right', group: 'Camera', keys: ['ArrowRight'] },
  { id: 'camera.up', label: 'Look up', group: 'Camera', keys: ['ArrowUp'] },
  { id: 'camera.down', label: 'Look down', group: 'Camera', keys: ['ArrowDown'] },
  { id: 'camera.raise', label: 'Raise the view', group: 'Camera', keys: ['Ctrl+ArrowUp'] },
  { id: 'camera.lower', label: 'Lower the view', group: 'Camera', keys: ['Ctrl+ArrowDown'] },
  { id: 'camera.in', label: 'Zoom in', group: 'Camera', keys: ['PageUp'] },
  { id: 'camera.out', label: 'Zoom out', group: 'Camera', keys: ['PageDown'] },
  { id: 'target.next', label: 'Next enemy', group: 'Game', keys: ['Tab'] },
  { id: 'pause', label: 'Pause', group: 'Game', keys: ['Space'] },
  { id: 'restart', label: 'Restart', group: 'Game', keys: ['Shift+KeyR'] },
  { id: 'chat', label: 'Write in the chat', group: 'Game', keys: ['Enter'] },
];

// What each place on the bar has until the player says otherwise.
const PLACES = [...['', 'Shift+'].flatMap((m) => ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'].map((k) => m + k))];

type Bound = Record<string, string>;
interface Saved { general: Bound; jobs: Record<string, Bound> }

// Keys the page or the browser keeps for itself, and why.
export function reserved(key: string): string | null {
  const base = key.split('+').at(-1)!;
  if (base === 'Escape') return t('Esc always leaves: it closes this, lets a target go and opens the menu.');
  if (key === 'F3') return t('F3 shows the frame rate.');
  if (key.startsWith('Meta+') || /^(Ctrl|Alt)\+/.test(key) && base === 'Tab') return t('Your system keeps that one for itself.');
  if (/^F(5|11|12)$/.test(base) || /^Ctrl\+(Shift\+)?Key[NTW]$/.test(key) || /^Ctrl\+(Shift\+)?Key[RLQ]$/.test(key) || key === 'Alt+F4') return t('Your browser keeps that one for itself.');
  return null;
}

export class Keys {
  // The bar's buttons in order, as set by the hotbar.
  private bar: string[] = [];
  private job = 0;
  private saved: Saved = { general: {}, jobs: {} };
  private byKey = new Map<string, string>();
  private readonly down = new Set<string>();
  private readonly holding = new Map<string, string>();
  private readonly pressed = new Map<string, () => void>();
  private names = new Map<string, string>();
  onPress: (id: string) => void = () => {};
  // Set while keys are being bound: takes every key instead of the game.
  capture: ((key: string | null, e: KeyboardEvent | PointerEvent) => void) | null = null;
  private readonly heard = new Set<() => void>();

  constructor() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Saved | null;
      const text = (o: unknown): Bound => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => typeof v === 'string'));
      if (s) this.saved = { general: text(s.general), jobs: Object.fromEntries(Object.entries(s.jobs ?? {}).map(([j, b]) => [j, text(b)])) };
    } catch { /* unreadable: the usual keys */ }
    this.index();
    // The letters printed on this board, where the browser tells (QWERTZ, AZERTY).
    void (navigator as unknown as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard?.getLayoutMap().then((m) => { this.names = new Map(m); this.changed(); }).catch(() => {});
    window.addEventListener('keydown', (e) => {
      const key = chord(e);
      if (this.capture) { e.preventDefault(); e.stopImmediatePropagation(); this.capture(key, e); return; }
      if (typing(e.target) || /^(Space|Enter|Tab|Arrow\w+|Page\w+)$/.test(e.code) && (e.target as HTMLElement).closest?.('#menu, #chat, dialog')) return;
      const id = key && this.find(key, e);
      if (!id) return;
      e.preventDefault();
      if (!e.repeat) this.press(e.code, id);
    }, true);
    window.addEventListener('keyup', (e) => this.release(e.code), true);
    // Not cancelled here: that would take away the mouse events below, which keep the browser from going back.
    window.addEventListener('pointerdown', (e) => {
      const key = chord(e);
      if (!key) return;
      if (this.capture) { e.stopImmediatePropagation(); this.capture(key, e); return; }
      const id = this.byKey.get(key) ?? this.byKey.get(`Mouse${e.button + 1}`);
      if (!id) return;
      this.press(`Mouse${e.button + 1}`, id);
    }, true);
    window.addEventListener('pointerup', (e) => this.release(`Mouse${e.button + 1}`), true);
    // The side buttons would leave the page.
    for (const type of ['mousedown', 'mouseup', 'auxclick'] as const) window.addEventListener(type, (e) => { if (e.button > 0 && e.button !== 2) e.preventDefault(); }, true);
    window.addEventListener('blur', () => this.letGo());
    // Ctrl+W closes the tab, and no page can take it: whoever raises the view while running is asked first.
    window.addEventListener('beforeunload', (e) => { if ([...this.down].some((id) => /^(move|strafe|camera)\./.test(id))) e.preventDefault(); });
  }

  private press(code: string, id: string): void {
    this.holding.set(code, id);
    this.down.add(id);
    this.pressed.get(id)?.();
    this.onPress(id);
  }

  private release(code: string): void {
    const id = this.holding.get(code);
    this.holding.delete(code);
    if (id && ![...this.holding.values()].includes(id)) this.down.delete(id);
  }

  letGo(): void { this.holding.clear(); this.down.clear(); }

  held(id: string): boolean { return this.down.has(id); }

  // A key nobody uses with Shift or Alt held does what it does alone, so that one can walk while
  // reaching for Shift+3. With Ctrl it is the browser's, unless Ctrl is down for a key of ours: one can
  // begin to walk while raising the view.
  private find(key: string, e: KeyboardEvent): string | undefined {
    const ours = !e.ctrlKey || [...this.down].some((id) => this.keyOf(id)?.includes('Ctrl+'));
    return this.byKey.get(key) ?? (e.metaKey || !ours ? undefined : this.byKey.get(e.code));
  }

  on(id: string, does: () => void): void { this.pressed.set(id, does); }

  // Hears when any key changes.
  listen(f: () => void): void { this.heard.add(f); }
  private changed(): void { for (const f of this.heard) f(); }

  setBar(job: number, ids: string[]): void {
    if (job === this.job && ids.join() === this.bar.join()) return;
    this.job = job;
    this.bar = ids;
    this.letGo();
    this.index();
    this.changed();
  }

  // Everything's key now. The player's own choices come first; a usual key another thing took is left out.
  private index(): void {
    const mine = this.saved.jobs[this.job] ?? {}, taken = new Map<string, string>();
    const all: [string, string, string | undefined][] = [
      ...GENERAL.map((g): [string, string, string | undefined] => [g.id, g.keys[0], this.saved.general[g.id]]),
      ...this.bar.map((id, n): [string, string, string | undefined] => [id, PLACES[n] ?? '', mine[id]]),
    ];
    for (const [id, , own] of all) if (own && !taken.has(own)) taken.set(own, id);
    for (const [id, usual, own] of all) if (own === undefined && usual && !taken.has(usual)) taken.set(usual, id);
    this.byKey = taken;
  }

  keyOf(id: string): string | null {
    for (const [key, i] of this.byKey) if (i === id) return key;
    return null;
  }

  // Gives `id` the key and returns what had it before.
  bind(id: string, key: string): string | null {
    const before = this.byKey.get(key) ?? null;
    if (before === id) return null;
    if (before) this.set(before, '');
    // Another job's own choice of it would come back with that job.
    if (GENERAL.some((g) => g.id === id)) for (const job of Object.values(this.saved.jobs)) for (const [i, k] of Object.entries(job)) if (k === key) job[i] = '';
    this.set(id, key);
    this.store();
    return before;
  }

  clear(id: string): void { this.set(id, ''); this.store(); }

  private set(id: string, key: string): void {
    if (GENERAL.some((g) => g.id === id)) this.saved.general[id] = key;
    else (this.saved.jobs[this.job] ??= {})[id] = key;
  }

  resetBar(): void { delete this.saved.jobs[this.job]; this.store(); }
  resetAll(): void { this.saved = { general: {}, jobs: {} }; this.store(); }

  private store(): void {
    localStorage.setItem(STORE, JSON.stringify(this.saved));
    this.letGo();
    this.index();
    this.changed();
  }

  // A key as one reads it on the board. `short` is for a button's corner.
  label(key: string | null, short = false): string {
    if (!key) return '';
    const parts = key.split('+'), base = parts.pop()!;
    const mods = parts.map((m) => (short ? { Shift: '⇧', Ctrl: 'C-', Alt: 'A-' }[m] ?? m : m + '+')).join('');
    return mods + this.name(base, short);
  }

  private name(code: string, short: boolean): string {
    const digit = /^Digit(\d)$/.exec(code)?.[1];
    if (digit) return digit;
    const pad = /^Numpad(.+)$/.exec(code)?.[1];
    if (pad) return `${short ? 'N' : 'Num '}${{ Add: '+', Subtract: '−', Multiply: '×', Divide: '/', Decimal: '.' }[pad] ?? pad}`;
    const mouse = /^Mouse(\d)$/.exec(code)?.[1];
    if (mouse) return `${short ? 'M' : 'Mouse '}${mouse}`;
    const fixed: Record<string, [string, string]> = {
      ArrowUp: ['↑', '↑'], ArrowDown: ['↓', '↓'], ArrowLeft: ['←', '←'], ArrowRight: ['→', '→'], PageUp: ['Page Up', 'PgU'], PageDown: ['Page Down', 'PgD'],
      Backspace: ['Backspace', 'Bsp'], Insert: ['Insert', 'Ins'], Delete: ['Delete', 'Del'], CapsLock: ['Caps Lock', 'Cap'], Space: ['Space', 'Spc'], Enter: ['Enter', 'Ent'],
    };
    if (fixed[code]) return fixed[code][short ? 1 : 0];
    const printed = this.names.get(code);
    if (printed) return printed.toUpperCase();
    return /^Key(.)$/.exec(code)?.[1] ?? { Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`', IntlBackslash: '<' }[code] ?? code;
  }
}

// Null for a modifier alone, and for the mouse's left and right.
function chord(e: KeyboardEvent | PointerEvent): string | null {
  let base: string;
  if ('code' in e) {
    if (!e.code || /^(Shift|Control|Alt|Meta|OS)/.test(e.code)) return null;
    base = e.code;
  } else {
    if (e.button === 0 || e.button === 2 || e.button < 0) return null;
    base = `Mouse${e.button + 1}`;
  }
  return `${e.metaKey ? 'Meta+' : ''}${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${base}`;
}

export function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return el?.tagName === 'SELECT' || el?.tagName === 'TEXTAREA' || el?.tagName === 'INPUT' && !/^(checkbox|range|button)$/.test((el as HTMLInputElement).type);
}
