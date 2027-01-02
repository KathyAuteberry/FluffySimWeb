import type { Actor, Snapshot } from './types';
import type { Keys } from './keys';
import { actionIconUrl } from './gamedata';
import { esc } from './escape';
import { onLanguage, t } from './i18n';
import { actionName } from './names';
import { JOBS_OF_ROLE } from './roles';
import { simText } from './simtext';
import { ROW, arrange, move, readPlaces, type Places } from './slots';

// A button the sim offers (SimHost.Hotbar): only what it acts on.
export interface Button {
  id: number; forms: number[]; name: string; kind: string; target: 'Self' | 'Ally' | 'Enemy';
  status: number; cast: number; recast: number; charges: number;
}

const WHAT: Record<string, string> = {
  Invulnerability: 'Nothing can kill you while it lasts.',
  Mitigation: 'You take less damage.',
  ShortMitigation: 'A short cooldown against a single hit.',
  PartyMitigation: 'The party takes less damage.',
  EnemyDebuff: 'Enemies close to you deal less damage.',
  Provoke: 'The enemy turns to you.',
  Interrupt: 'Stops an enemy’s cast, if its cast bar flashes.',
  KnockbackImmunity: 'Knockbacks and draw-ins don’t move you.',
  Sprint: 'You run faster.',
  Cleanse: 'Takes a curable debuff off.',
  Shield: 'A barrier that takes the next damage.',
  Attack: 'One weapon swing, for enemies that care who hit them.',
  LimitBreak: 'Your job’s limit break, while the party’s gauge has a bar.',
};
const AIM: Record<string, string> = {
  Ally: 'Goes to the party member you have targeted (click one in the party list), or else to you; one that can’t go to yourself takes the other tank.',
  Enemy: 'Goes to the enemy you have targeted, or else to the nearest.',
};

const said = (b: Button): string => actionName(b.id, b.name);
export const buttonKey = (b: Button): string => (b.kind === 'LimitBreak' ? 'bar.limit' : b.kind === 'Attack' ? 'bar.attack' : `bar.${b.id}`);

interface Slot { button: Button; element: HTMLButtonElement; key: HTMLElement; time: HTMLElement; left: HTMLElement; charges: HTMLElement; shown: string }

const STORE = 'fsw.places';
// Seats that bring the same kind of job share their places: both tanks, all melee.
const roleOf = (job: number): string => String(Math.min(...JOBS_OF_ROLE.find((jobs) => jobs.includes(job)) ?? [0]));

export class Hotbar {
  private slots: Slot[] = [];
  private readonly places = readPlaces(localStorage.getItem(STORE));
  private role = '0';
  private editing = false;
  private dragged: { slot: Slot; from: number; x: number; y: number; over: HTMLElement | null } | null = null;
  // Told what a drag did, in words.
  moved: (text: string) => void = () => {};
  private readonly cast = document.getElementById('own-cast')!;
  private castShown = '';
  private list = '';
  private limit = false;

  constructor(private readonly element: HTMLElement, private readonly keys: Keys, private readonly use: (b: Button) => void) {
    keys.listen(() => this.label());
    onLanguage(() => { this.label(); for (const s of this.slots) { const b = s.element.querySelector('.face > b'); if (b) b.textContent = face(s.button); } });
    // What sits above it moves up when it takes two rows.
    new ResizeObserver(() => document.documentElement.style.setProperty('--bar', `${element.offsetHeight}px`)).observe(element);
    // Not focused by a click: Space and Enter would press the button again.
    element.addEventListener('mousedown', (e) => e.preventDefault());
    element.addEventListener('click', (e) => {
      const slot = this.slots.find((s) => s.element === (e.target as HTMLElement).closest('.slot'));
      if (slot && !keys.capture) this.press(slot);
    });
    element.addEventListener('pointerdown', (e) => { if (this.editing && e.button === 0) this.lift(e); });
    window.addEventListener('pointermove', (e) => this.drag(e));
    window.addEventListener('pointerup', () => this.drop(true));
    window.addEventListener('pointercancel', () => this.drop(false));
  }

  set(job: number, buttons: Button[]): void {
    const list = JSON.stringify(buttons), role = roleOf(job);
    if (list !== this.list || role !== this.role) {
      this.drop(false);
      this.list = list;
      this.role = role;
      this.slots = buttons.map((button) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.tabIndex = -1;
        element.className = `slot kind-${button.kind}`;
        element.dataset.bind = buttonKey(button);
        element.innerHTML = `<span class="face"><b>${esc(face(button))}</b></span><i class="sweep"></i><span class="left"></span><span class="time"></span><span class="charges"></span><kbd></kbd>`;
        const icon = actionIconUrl(button.id);
        if (icon) {
          const img = new Image();
          img.alt = '';
          img.onload = () => element.querySelector('.face')!.replaceChildren(img);
          img.src = icon;
        }
        const part = (c: string): HTMLElement => element.querySelector(c)!;
        return { button, element, key: part('kbd'), time: part('.time'), left: part('.left'), charges: part('.charges'), shown: '' };
      });
      this.lay();
    }
    this.keys.setBar(job, buttons.map(buttonKey));
    this.label();
  }

  // Puts the buttons in their places. Free places show only while they are being moved.
  private lay(): void {
    const ids = this.slots.map((s) => buttonKey(s.button)), bar = arrange(ids, this.places[this.role] ?? {});
    const used = bar.reduce((last, id, n) => (id ? n + 1 : last), 0), shown = this.editing ? bar.length : used;
    this.element.style.setProperty('--row', String(Math.min(ROW, shown)));
    this.element.replaceChildren(...bar.slice(0, shown).map((id, place) => {
      const slot = this.slots.find((s) => buttonKey(s.button) === id)?.element ?? document.createElement('div');
      if (!id) slot.className = 'free';
      slot.dataset.place = String(place);
      return slot;
    }));
  }

  // While keys are being set, buttons can be dragged instead of pressed.
  edit(on: boolean): void {
    this.drop(false);
    this.editing = on;
    this.lay();
  }

  resetPlaces(): void {
    delete this.places[this.role];
    localStorage.setItem(STORE, JSON.stringify(this.places));
    this.lay();
  }

  private lift(e: PointerEvent): void {
    const slot = this.slots.find((s) => s.element === (e.target as HTMLElement).closest('.slot'));
    if (!slot) return;
    // A finger's pointer would stay with the button it went down on.
    if (slot.element.hasPointerCapture(e.pointerId)) slot.element.releasePointerCapture(e.pointerId);
    this.dragged = { slot, from: Number(slot.element.dataset.place), x: e.clientX, y: e.clientY, over: null };
  }

  private drag(e: PointerEvent): void {
    const d = this.dragged;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.slot.element.classList.contains('dragged') && Math.hypot(dx, dy) < 5) return;
    d.slot.element.classList.add('dragged');
    d.slot.element.style.transform = `translate(${dx}px, ${dy}px)`;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('#hotbar [data-place]') ?? null;
    if (over === d.over) return;
    d.over?.classList.remove('onto');
    d.over = over;
    over?.classList.add('onto');
  }

  private drop(done: boolean): void {
    const d = this.dragged;
    if (!d) return;
    this.dragged = null;
    d.over?.classList.remove('onto');
    d.slot.element.classList.remove('dragged');
    d.slot.element.style.transform = '';
    if (!done || !d.over) return;
    const other = this.slots.find((s) => s.element === d.over), places: Places = this.places[this.role] ?? {};
    this.places[this.role] = move(this.slots.map((s) => buttonKey(s.button)), places, d.from, Number(d.over.dataset.place));
    localStorage.setItem(STORE, JSON.stringify(this.places));
    this.lay();
    this.moved(other ? t('“{a}” and “{b}” have changed places. Their keys went with them.', { a: said(d.slot.button), b: said(other.button) }) : t('“{a}” has a new place. Its key went with it.', { a: said(d.slot.button) }));
  }

  private label(): void {
    for (const { button, element, key } of this.slots) {
      const bound = this.keys.keyOf(buttonKey(button));
      key.textContent = this.keys.label(bound, true);
      const recast = button.recast > 0 ? t(button.charges > 1 ? '{n} s cooldown, {charges} charges' : '{n} s cooldown', { n: button.recast, charges: button.charges }) : '';
      element.title = [said(button) + (bound ? ` (${this.keys.label(bound)})` : ''), t(WHAT[button.kind] ?? ''), t(AIM[button.target] ?? ''), [button.cast > 0 ? t('{n} s cast: stand still', { n: button.cast }) : '', recast].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
      element.setAttribute('aria-label', said(button));
    }
  }

  // The button an action is on, whichever of its forms the duty's level gives.
  forAction(action: number): { button: Button; bind: string } | null {
    const s = this.slots.find((x) => x.button.id === action || x.button.forms.includes(action)) ?? (this.limit ? this.slots.find((x) => x.button.kind === 'LimitBreak') : undefined);
    return s ? { button: s.button, bind: buttonKey(s.button) } : null;
  }

  // Lights the buttons Learn Mode asks for.
  ask(asked: { bind: string }[]): void { for (const s of this.slots) s.element.classList.toggle('asked', asked.some((a) => a.bind === buttonKey(s.button))); }

  nameOf(id: string): string | null { const s = this.slots.find((x) => buttonKey(x.button) === id); return s ? said(s.button) : null; }

  // Whether the key was one of the bar's.
  pressKey(id: string): boolean {
    const slot = this.slots.find((s) => buttonKey(s.button) === id);
    if (slot) this.press(slot);
    return !!slot;
  }

  private press(slot: Slot): void {
    this.use(slot.button);
    slot.element.classList.remove('pressed');
    void slot.element.offsetWidth;
    slot.element.classList.add('pressed');
  }

  update(snap: Snapshot): void {
    const actors = snap.actors ?? [], me = actors.find((a) => a.player), recasts = new Map(snap.recasts ?? []);
    this.limit = !!snap.limitBreak;
    for (const slot of this.slots) {
      const { button, element } = slot;
      const left = recasts.get(button.id) ?? 0, ready = button.charges - Math.ceil(left / Math.max(0.01, button.recast) - 1e-3);
      // With charges in hand the clock counts to the next one.
      const wait = left <= 0 ? 0 : left % button.recast || button.recast;
      const on = lasting(button, actors, me);
      const off = button.kind === 'LimitBreak' && !snap.limitBreak;
      const shown = [Math.ceil(wait), (wait / Math.max(0.01, button.recast)).toFixed(3), ready, Math.ceil(on), off].join();
      if (shown === slot.shown) continue;
      slot.shown = shown;
      element.style.setProperty('--wait', String(wait / Math.max(0.01, button.recast)));
      element.classList.toggle('cooling', wait > 0);
      element.classList.toggle('spent', wait > 0 && ready < 1);
      element.classList.toggle('active', on > 0);
      element.classList.toggle('off', off);
      slot.time.textContent = wait > 0 && ready < 1 ? count(wait) : '';
      slot.left.textContent = on > 0 && Number.isFinite(on) ? String(Math.ceil(on)) : '';
      slot.charges.textContent = button.charges > 1 ? String(Math.max(0, ready)) : '';
    }
    const c = snap.casting, html = c ? `<div style="width:${((100 * c.current) / Math.max(0.01, c.total)).toFixed(1)}%"></div><span>${esc(simText(c.name))}</span><em>${Math.max(0, c.total - c.current).toFixed(1)}</em>` : '';
    if (html !== this.castShown) { this.cast.innerHTML = this.castShown = html; this.cast.hidden = !html; }
  }
}

// Seconds its effect still lasts, on the player first, then on whoever has it.
function lasting(b: Button, actors: Actor[], me: Actor | undefined): number {
  if (!b.status) return 0;
  const on = (a: Actor | undefined): number => a?.statuses.find((s) => s.id === b.status)?.remaining ?? 0;
  if (b.target === 'Self') return on(me);
  return on(me) || Math.max(0, ...actors.filter((a) => (b.target === 'Enemy' ? a.hostile : a.role)).map(on));
}

const count = (s: number): string => (s >= 100 ? `${Math.ceil(s / 60)}m` : String(Math.ceil(s)));

const face = (b: Button): string => initials(b.kind === 'LimitBreak' ? b.name : said(b));
function initials(name: string): string {
  const words = name.split(/[\s:]+/).filter((w) => !/^(of|the)$/i.test(w));
  return (words.length > 1 ? words.map((w) => w[0]).join('') : name.slice(0, 3)).slice(0, 3);
}
