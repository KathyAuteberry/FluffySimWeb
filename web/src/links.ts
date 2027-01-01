// Links that open the page with a selection already made. They never start anything.
//   ?scenario=futures-rewritten-p4-crystallize-time&strat=elemental&seat=D1&seed=1234&set=your-debuff.red-ice~corner.ne
// FluffySim's own button writes the settings as own=…, in a form only the sim reads (ScenarioSettingsLink).
// The older names still work: a fight's full id, a strat or role by number (tools/bench and bookmarks use them).

import { t } from './i18n.ts';

export interface Fight { id: string; duty: string; strats?: string[]; native?: boolean }
export interface Selection { fight: Fight; strat: number; seat?: string; seed?: string; set?: Record<string, string> }
export interface Found { strat?: number; role?: number; seed?: string; set?: Record<string, string>; own?: string; notes: string[] }

export const slug = (text: string): string => text.normalize('NFKD').toLowerCase()
  .replace(/['’]/g, '').replace(/α/g, 'alpha').replace(/β/g, 'beta').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const fightSlug = (id: string): string => slug(id.replace('(Ultimate)', ''));
const dutySlug = (duty: string): string => slug(duty.replace('(Ultimate)', ''));

// A strat by its name, so that one added before it changes no link; by number where the name has no letters or two share it.
function stratName(strats: string[], n: number): string {
  const name = slug(strats[n] ?? '');
  return name && !/^\d+$/.test(name) && strats.filter((s) => slug(s) === name).length === 1 ? name : String(n);
}

export function linkTo(base: string, fights: readonly Fight[], s: Selection): string {
  const name = fightSlug(s.fight.id), alone = fights.filter((f) => fightSlug(f.id) === name).length <= 1;
  const parts = [`scenario=${alone ? name : encodeURIComponent(s.fight.id)}`];
  if ((s.fight.strats?.length ?? 0) > 1) parts.push(`strat=${stratName(s.fight.strats!, s.strat)}`);
  if (s.seat) parts.push(`seat=${s.seat}`);
  if (s.seed) parts.push(`seed=${encodeURIComponent(s.seed)}`);
  const set = writeSet(s.set ?? {});
  if (set) parts.push(`set=${set}`);
  return `${base}?${parts.join('&')}`;
}

// Settings are named and valued in lower-case words, digits, dots, slashes and minus signs: none needs escaping.
export const writeSet = (set: Record<string, string>): string => Object.entries(set).map(([k, v]) => `${k}.${v}`).join('~');
export function readSet(text: string): Record<string, string> {
  const set: Record<string, string> = {};
  for (const part of text.split('~')) {
    const dot = part.indexOf('.');
    if (dot > 0 && dot < part.length - 1) set[part.slice(0, dot)] = part.slice(dot + 1);
  }
  return set;
}

// The full id of the fight an address names, or undefined. `duty` alone names that duty's first.
export function fightNamed(params: URLSearchParams, fights: readonly Fight[]): string | undefined {
  const named = params.get('scenario'), duty = params.get('duty');
  if (named) {
    const same = fights.filter((f) => fightSlug(f.id) === slug(named.replace('(Ultimate)', '')));
    return (fights.find((f) => f.id === named) ?? same.find((f) => f.native !== false) ?? same[0])?.id;
  }
  return duty ? fights.find((f) => f.native !== false && dutySlug(f.duty) === dutySlug(duty))?.id : undefined;
}

// What else the address chooses for that fight, and in plain words what of it means nothing here.
export function readLink(params: URLSearchParams, fight: Fight | undefined, seats: readonly string[]): Found {
  const found: Found = { notes: [] };
  const strat = params.get('strat'), strats = fight?.strats ?? [];
  if (strat && fight) {
    const n = /^\d+$/.test(strat) ? Number(strat) : strats.findIndex((s) => slug(s) === slug(strat));
    if (n >= 0 && n < strats.length) found.strat = n;
    else found.notes.push(t('This link asks for a strategy this fight doesn’t have: “{name}”.', { name: strat }));
  }
  const seat = params.get('seat') ?? params.get('role');
  if (seat) {
    const n = /^\d+$/.test(seat) ? Number(seat) : seats.indexOf(seat.toUpperCase());
    if (n >= 0 && n < seats.length) found.role = n;
    else found.notes.push(t('This link asks for a seat that doesn’t exist: “{name}”.', { name: seat }));
  }
  const seed = params.get('seed');
  if (seed) {
    if (/^-?\d{1,10}$/.test(seed)) found.seed = seed;
    else found.notes.push(t('The seed in this link isn’t a number, so each run gets a new one.'));
  }
  const set = params.get('set');
  if (set && fight) found.set = readSet(set);
  const own = params.get('own');
  if (own && fight) found.own = own;
  return found;
}
