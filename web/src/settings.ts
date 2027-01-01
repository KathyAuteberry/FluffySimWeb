// The menu's settings: what FluffySim's own window has for a fight (sim Host/ScenarioSettings.cs), kept for each
// fight in this browser, and the choices all fights share.
import './settings.css';
import { esc } from './escape';
import { onLanguage, t } from './i18n';
import { ROLE_SHORT } from './roles';
import type { MpState, Sim } from './sim';
import { hostText, isHostText, settingText } from './simtext';
import type { CatalogEntry } from './types';

interface Choice { name: string; key: string; disabled?: boolean; tip?: string }
interface Control { kind: 'choice' | 'check' | 'number' | 'button' | 'text' | 'dim' | 'warn' | 'fold'; key?: string; text: string; tip?: string; disabled?: boolean; value?: number; min?: number; max?: number; step?: number; choices?: Choice[] }
interface Row { label?: string; tip?: string; items: Control[] }
export interface Form { fight: Row[]; players: Row[]; conflicts: string[]; shown: string[]; ignored: string[]; changed: Record<string, string>; host?: string[] }
type Values = Record<string, string>;
interface Kept { strat?: string; set?: Values }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const FIGHTS = 'fsw.fights', SHARED = 'fsw.options';
function read<T>(key: string, otherwise: T): T { try { return { ...otherwise, ...JSON.parse(localStorage.getItem(key) ?? '{}') as T }; } catch { return otherwise; } }
function keep(key: string, value: unknown): void { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* no storage: for this visit only */ } }

const isControl = (c: Control): boolean => c.kind !== 'text' && c.kind !== 'dim' && c.kind !== 'warn' && c.kind !== 'fold';
// Every text of FluffySim's windows is shown through here and nowhere else, in the page's
// language. The windows name some seats as its code does.
const SEATS = new RegExp(`\\b(${Object.keys(ROLE_SHORT).join('|')})\\b`, 'g');
const seats = (text: string): string => esc(text.replace(SEATS, (r) => ROLE_SHORT[r]));
const words = (text: string): string => seats(settingText(text));
const tipped = (tip?: string): string => (tip ? ` title="${words(tip)}"` : '');
const mark = (tip?: string): string => (tip ? `<span class="tip" tabindex="0" role="note" aria-label="${words(tip)}" title="${words(tip)}">?</span>` : '');
// Few and short enough to stand beside each other.
const inRow = (choices: Choice[]): boolean => choices.length <= 4 && choices.reduce((n, c) => n + c.name.length + 4, 0) <= 40;

function control(c: Control, label: string): string {
  const off = c.disabled ? ' disabled' : '', name = `data-set="${esc(c.key ?? '')}"`, called = c.text || label;
  switch (c.kind) {
    case 'choice': {
      const list = c.choices ?? [], before = c.text ? `<span>${words(c.text)}</span>` : '';
      if (inRow(list)) return `${before}<span class="segments" role="radiogroup" aria-label="${words(called)}">${list.map((o, i) => `<label${tipped(o.tip ?? c.tip)}><input type="radio" name="set:${esc(c.key ?? '')}" ${name} value="${esc(o.key)}"${i === c.value ? ' checked' : ''}${off || (o.disabled ? ' disabled' : '')} /><span>${words(o.name)}</span></label>`).join('')}</span>`;
      return `${before}<select ${name} aria-label="${words(called)}"${tipped(c.tip)}${off}>${list.map((o, i) => `<option value="${esc(o.key)}"${i === c.value ? ' selected' : ''}${o.disabled ? ' disabled' : ''}${tipped(o.tip)}>${words(o.name)}</option>`).join('')}</select>`;
    }
    case 'check': return `<label class="check"${tipped(c.tip)}><input type="checkbox" ${name}${c.value ? ' checked' : ''}${off} /> ${words(called)}</label>`;
    case 'number': return `${c.text ? `<span>${words(c.text)}</span>` : ''}<input type="number" ${name} aria-label="${words(called)}" value="${c.value}"${c.min === undefined ? '' : ` min="${c.min}"`}${c.max === undefined ? '' : ` max="${c.max}"`} step="${c.step ?? 1}"${tipped(c.tip)}${off} />${c.min === undefined || c.max === undefined ? '' : `<small>${t('{min} to {max}', { min: c.min, max: c.max })}</small>`}`;
    case 'button': return `<button type="button" ${name}${tipped(c.tip)}${off}>${words(c.text)}</button>`;
    case 'dim': return `<small>${words(c.text)}</small>`;
    case 'warn': return `<span class="conflict">${words(c.text)}</span>`;
    default: return `<span>${words(c.text)}</span>${mark(c.tip)}`;
  }
}

function rows(list: Row[]): string {
  let html = '', folded = false;
  for (const { label, tip, items } of list) {
    const fold = items.find((i) => i.kind === 'fold');
    if (fold) { html += `${folded ? '</details>' : ''}<details class="fold"><summary>${words(fold.text)}</summary>`; folded = true; continue; }
    if (!items.length && !label) continue;
    if (!label && !items.some(isControl)) { html += `<p>${items.map((c) => control(c, '')).join(' ')}</p>`; continue; }
    // A lone control's own label is its row's.
    const [only] = items, own = !label && items.length === 1 && only.kind !== 'check' && only.kind !== 'button';
    // And a lone box without words of its own takes its row's, beside the box.
    if (label && items.length === 1 && only.kind === 'check' && !only.text) { html += `<div class="row"><span class="what">${control({ ...only, text: label }, label)}${mark(tip)}</span></div>`; continue; }
    const name = label ?? (own ? only.text : '');
    html += `<div class="row">${name ? `<span class="name">${words(name)}${mark(tip)}</span>` : ''}<span class="what">${(own ? [{ ...only, text: '' }] : items).map((c) => control(c, name)).join('')}</span></div>`;
  }
  return html + (folded ? '</details>' : '');
}

const SHARED_DEFAULTS = { hard: false, party: true, god: false, again: false, alone: false };

export interface SettingsPage { sim(): Sim | null; fight(): CatalogEntry | undefined; seat(): number; strat: HTMLSelectElement; say(text: string, too?: boolean): void }

export class Settings {
  readonly shared = read(SHARED, SHARED_DEFAULTS);
  // Of the fight shown now; what a link brings stays out of the browser's memory until something is changed.
  changed: Values = {};
  private readonly kept = read<Record<string, Kept>>(FIGHTS, {});
  private readonly applied = new Set<string>();
  private readonly box = $<HTMLDetailsElement>('fight-settings');
  private readonly form = $('settings-form');
  private readonly waymarks = $<HTMLSelectElement>('waymarks');
  private linked: { id: string; set: Values | string } | null = null;
  private asked = 0;
  private drawn = '';
  private room = '';
  private guest = false;

  constructor(private readonly page: SettingsPage) {
    this.form.addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement | HTMLSelectElement, key = input.dataset.set;
      if (key) this.change(key, input instanceof HTMLInputElement && input.type === 'checkbox' ? (input.checked ? 'on' : 'off') : input.value);
    });
    this.form.addEventListener('click', (e) => {
      const button = (e.target as HTMLElement).closest<HTMLElement>('button[data-set]');
      if (button) this.change(button.dataset.set!, '');
    });
    $('settings-reset').addEventListener('click', () => this.apply({}, true));
    page.strat.addEventListener('change', () => { this.remember({ strat: this.stratName() }); this.fillWaymarks(); });
    this.waymarks.addEventListener('change', () => this.send());
    const boxes = { party: $<HTMLInputElement>('show-party'), god: $<HTMLInputElement>('god-mode'), again: $<HTMLInputElement>('start-again'), alone: $<HTMLInputElement>('play-alone') };
    for (const [name, box] of Object.entries(boxes) as [keyof typeof boxes, HTMLInputElement][]) {
      box.checked = this.shared[name];
      box.addEventListener('change', () => { this.shared[name] = box.checked; this.share(); });
    }
    onLanguage(() => this.redraw());
    const hard = $<HTMLInputElement>('bots-hard'), easy = $<HTMLInputElement>('bots-easy');
    (this.shared.hard ? hard : easy).checked = true;
    for (const b of [hard, easy]) b.addEventListener('change', () => { this.shared.hard = hard.checked; this.share(); });
  }

  // Settings a link brings for one fight: the page's own, or the plugin's as one word.
  fromLink(id: string, set: Values | string): void { this.linked = { id, set }; }

  // Another fight is chosen, or the first one. Its strats are in the list already.
  show(wantedStrat?: number): void {
    const fight = this.page.fight();
    if (!fight) return;
    const kept = this.kept[fight.id]?.strat, n = wantedStrat ?? fight.strats.indexOf(kept ?? '');
    if (n >= 0) this.page.strat.value = String(n);
    this.fillWaymarks();
    $('play-alone').parentElement!.hidden = !fight.alone;
    if (this.linked?.id === fight.id) {
      const { set } = this.linked;
      this.linked = null;
      this.applied.add(fight.id);
      this.apply(set, false, true);
    } else if (!this.applied.has(fight.id) && this.kept[fight.id]?.set) {
      this.applied.add(fight.id);
      this.apply(this.kept[fight.id].set!, false);
    } else this.refresh();
  }

  // As it is now: another seat, another place in the room.
  refresh(): void { this.ask((sim, id, seat) => sim.settings(id, seat)); }

  private change(key: string, value: string): void { this.ask((sim, id, seat) => sim.changeSetting(id, seat, key, value), true); }

  private apply(set: Values | string, save: boolean, fromLink = false): void {
    this.ask((sim, id, seat) => typeof set === 'string' ? sim.ownSettings(id, seat, set) : sim.applySettings(id, seat, set), save, (form) => {
      if (fromLink && form.ignored?.length) this.page.say(t('Settings in this link that can’t be used here were left out: {n}.', { n: form.ignored.length }), true);
    });
  }

  private ask(does: (sim: Sim, id: string, seat: number) => Promise<Form>, save = false, then?: (form: Form) => void): void {
    const sim = this.page.sim(), id = this.page.fight()?.id, n = ++this.asked;
    if (!sim || !id) return;
    void does(sim, id, this.page.seat()).then((form) => {
      if (save && form.changed) this.save(id, form);
      if (n === this.asked) this.draw(form);
      then?.(form);
    }).catch((e) => { console.error('settings', e); this.page.say(t('This fight’s settings didn’t load.')); });
  }

  // What only a host's form has is kept for the next time they host.
  private save(id: string, form: Form): void {
    const rest = Object.fromEntries(Object.entries(this.kept[id]?.set ?? {}).filter(([k]) => !form.shown.includes(k)));
    this.remember({ set: { ...rest, ...form.changed } }, id);
  }

  private remember(what: Kept, id = this.page.fight()?.id): void {
    if (!id) return;
    this.kept[id] = { ...this.kept[id], ...what };
    keep(FIGHTS, this.kept);
  }

  private stratName(): string | undefined { return this.page.fight()?.strats[Number(this.page.strat.value)]; }

  // The same form in other words, after a change of language.
  redraw(): void { if (this.drawn) { const form = JSON.parse(this.drawn) as Form; this.drawn = ''; this.draw(form); } }

  private draw(form: Form): void {
    const text = JSON.stringify(form);
    if (text === this.drawn) return;
    this.drawn = text;
    this.guest = !!form.host;
    this.changed = form.changed ?? {};
    const held = document.activeElement, focus = held instanceof HTMLElement && this.form.contains(held) ? held.dataset.set : undefined;
    if (form.host) {
      const host = form.host.filter(isHostText);
      // FluffySim's own first line says whose settings they are.
      this.form.innerHTML = `<p>${t('Only the host can change these.')}</p>${host.map((l) => `<p>${seats(hostText(l))}</p>`).join('')}`;
      this.box.hidden = !host.length;
    } else {
      this.form.innerHTML = rows(form.fight) + (form.players.length ? `<h3>${t('What each player gets')}</h3><p>${t('Pick a seat, then what that player gets. Anyone left on Auto gets the fight’s own roll.')}</p>${rows(form.players)}` : '');
      this.box.hidden = ![...form.fight, ...form.players].some((r) => r.items.some(isControl));
    }
    if (focus) {
      const same = [...this.form.querySelectorAll<HTMLInputElement>(`[data-set="${CSS.escape(focus)}"]`)];
      (same.find((i) => i.type === 'radio' && i.checked) ?? same[0])?.focus();
    }
    const n = Object.keys(this.changed).length;
    $('settings-state').textContent = t(form.host ? 'set by the host' : n ? '{n} changed' : 'nothing changed', { n });
    this.box.classList.toggle('changed', n > 0);
    const reset = $<HTMLButtonElement>('settings-reset');
    reset.hidden = !!form.host;
    reset.disabled = !n;
    $('settings-conflicts').textContent = (form.conflicts ?? []).map(settingText).join(' ');
  }

  private fillWaymarks(): void {
    const fight = this.page.fight(), names = fight?.waymarks ?? [], own = fight?.marks[Number(this.page.strat.value)] ?? -1;
    const before = this.waymarks.selectedOptions[0]?.textContent;
    this.waymarks.innerHTML = names.map((n, i) => `<option value="${i}">${esc(n)}</option>`).join('');
    // A strategy with a layout of its own brings it along, as in the plugin.
    this.waymarks.value = String(own >= 0 ? own : Math.max(0, names.indexOf(before ?? '')));
    this.waymarks.parentElement!.hidden = names.length < 2;
    this.send();
  }

  private share(): void { keep(SHARED, this.shared); this.send(); }

  send(): void {
    const s = this.shared;
    this.page.sim()?.setOptions(s.hard, s.party, s.god, s.alone, Number(this.waymarks.value || 0));
  }

  // Twice a second: joining, hosting, a seat, a start and the host's changes all change what is shown.
  look(s: MpState): void {
    for (const id of ['god-mode', 'start-again', 'play-alone']) {
      const box = $<HTMLInputElement>(id);
      box.disabled = s.inSession;
      box.parentElement!.classList.toggle('off', s.inSession);
    }
    const room = [s.inSession, s.isHost, s.started, s.myRole].join();
    if (room !== this.room) {
      const became = s.isHost && !this.room.startsWith('true,true');
      this.room = room;
      const id = this.page.fight()?.id, set = id ? this.kept[id]?.set : undefined;
      // A host has more settings than somebody alone; those kept from last time come back.
      if (became && set) this.apply({ ...set, ...this.changed }, false); else this.refresh();
    } else if (this.guest) this.refresh();
  }

  // Whether to go again after a run, as the plugin does: only after a clean one.
  private before = '';
  runEnded(status: string | undefined, alone: boolean): boolean {
    const was = this.before;
    this.before = status ?? '';
    if (!this.shared.again || !alone || was === this.before) return false;
    if (/Failed|Mistake|Frozen/.test(this.before)) {
      $<HTMLInputElement>('start-again').checked = this.shared.again = false;
      this.share();
      this.page.say(t('“Start again after a clean run” is off: this run had a mistake.'));
      return false;
    }
    return was === 'Running' && this.before === 'Succeeded';
  }
}
