import type { Actor, Snapshot } from './types';
import type { Keys } from './keys';
import { actionIconUrl } from './gamedata';
import { esc } from './escape';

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

export const buttonKey = (b: Button): string => (b.kind === 'LimitBreak' ? 'bar.limit' : b.kind === 'Attack' ? 'bar.attack' : `bar.${b.id}`);

interface Slot { button: Button; element: HTMLButtonElement; key: HTMLElement; time: HTMLElement; left: HTMLElement; charges: HTMLElement; shown: string }

export class Hotbar {
  private slots: Slot[] = [];
  private readonly cast = document.getElementById('own-cast')!;
  private castShown = '';
  private list = '';
  private limit = false;

  constructor(private readonly element: HTMLElement, private readonly keys: Keys, private readonly use: (b: Button) => void) {
    keys.listen(() => this.label());
    // What sits above it moves up when it takes two rows.
    new ResizeObserver(() => document.documentElement.style.setProperty('--bar', `${element.offsetHeight}px`)).observe(element);
    // Not focused by a click: Space and Enter would press the button again.
    element.addEventListener('mousedown', (e) => e.preventDefault());
    element.addEventListener('click', (e) => {
      const slot = this.slots.find((s) => s.element === (e.target as HTMLElement).closest('.slot'));
      if (slot && !keys.capture) this.press(slot);
    });
  }

  set(job: number, buttons: Button[]): void {
    const list = JSON.stringify(buttons);
    if (list !== this.list) {
      this.list = list;
      this.element.innerHTML = '';
      this.slots = buttons.map((button) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.tabIndex = -1;
        element.className = `slot kind-${button.kind}`;
        element.dataset.bind = buttonKey(button);
        element.innerHTML = `<span class="face"><b>${esc(initials(button.name))}</b></span><i class="sweep"></i><span class="left"></span><span class="time"></span><span class="charges"></span><kbd></kbd>`;
        const icon = actionIconUrl(button.id);
        if (icon) {
          const img = new Image();
          img.alt = '';
          img.onload = () => element.querySelector('.face')!.replaceChildren(img);
          img.src = icon;
        }
        this.element.appendChild(element);
        const part = (c: string): HTMLElement => element.querySelector(c)!;
        return { button, element, key: part('kbd'), time: part('.time'), left: part('.left'), charges: part('.charges'), shown: '' };
      });
    }
    this.keys.setBar(job, buttons.map(buttonKey));
    this.label();
  }

  private label(): void {
    for (const { button, element, key } of this.slots) {
      const bound = this.keys.keyOf(buttonKey(button));
      key.textContent = this.keys.label(bound, true);
      const recast = button.recast > 0 ? `${button.recast} s cooldown${button.charges > 1 ? `, ${button.charges} charges` : ''}` : '';
      element.title = [button.name + (bound ? ` (${this.keys.label(bound)})` : ''), WHAT[button.kind], AIM[button.target], [button.cast > 0 ? `${button.cast} s cast: stand still` : '', recast].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
      element.setAttribute('aria-label', button.name);
    }
  }

  // The button an action is on, whichever of its forms the duty's level gives.
  forAction(action: number): { button: Button; bind: string } | null {
    const s = this.slots.find((x) => x.button.id === action || x.button.forms.includes(action)) ?? (this.limit ? this.slots.find((x) => x.button.kind === 'LimitBreak') : undefined);
    return s ? { button: s.button, bind: buttonKey(s.button) } : null;
  }

  // Lights the buttons Learn Mode asks for.
  ask(asked: { bind: string }[]): void { for (const s of this.slots) s.element.classList.toggle('asked', asked.some((a) => a.bind === buttonKey(s.button))); }

  nameOf(id: string): string | null { return this.slots.find((s) => buttonKey(s.button) === id)?.button.name ?? null; }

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
    const c = snap.casting, html = c ? `<div style="width:${((100 * c.current) / Math.max(0.01, c.total)).toFixed(1)}%"></div><span>${esc(c.name)}</span><em>${Math.max(0, c.total - c.current).toFixed(1)}</em>` : '';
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

function initials(name: string): string {
  const words = name.split(/[\s:]+/).filter((w) => !/^(of|the)$/i.test(w));
  return (words.length > 1 ? words.map((w) => w[0]).join('') : name.slice(0, 3)).slice(0, 3);
}
