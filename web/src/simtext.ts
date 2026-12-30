// FluffySim speaks English. What it tells the player is put into the page's language here: by the whole text, or
// by a pattern where it holds numbers, places, seats or names (ja-sim.ts; the scenario settings: ja-settings.ts).
import { fill, language } from './i18n.ts';
import { JA_SETTINGS } from './ja-settings.ts';
import { JA_DIRECTIONS, JA_DUTIES, JA_FIGHTS, JA_SIM, JA_WHERE } from './ja-sim.ts';
import { dutyOf, rowName, word } from './names.ts';
import { ROLE_SHORT } from './roles.ts';

const DIR = '(?:N|NE|E|SE|S|SW|W|NW)';
// What a {name} in a pattern stands for; anything else is text taken over as it is.
const KINDS: Record<string, string> = { where: `${DIR}, \\d+y out|in the middle`, dir: DIR, n: '\\d+', m: '\\d+', role: Object.keys(ROLE_SHORT).join('|') };

interface Pattern { test: RegExp; keys: string[]; to: string; fixed: number }
const patterns = new Map<Record<string, string>, Pattern[]>();
function compiled(table: Record<string, string>): Pattern[] {
  const known = patterns.get(table);
  if (known) return known;
  const made = Object.entries(table).filter(([from]) => from.includes('{')).map(([from, to]) => {
    const keys: string[] = [];
    const source = from.split(/(\{\w+\})/).map((part) => {
      const key = /^\{(\w+)\}$/.exec(part)?.[1];
      if (!key) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      keys.push(key);
      return `(${KINDS[key] ?? '.+?'})`;
    }).join('');
    return { test: new RegExp(`^${source}$`, 's'), keys, to, fixed: from.replace(/\{\w+\}/g, '').length };
  // The one that says most itself comes first.
  }).sort((a, b) => b.fixed - a.fixed);
  patterns.set(table, made);
  return made;
}

// [Name], [a40202|Name] or [s2452|Name]: the game's own name, by its action or status row where the English one has several.
const named = (text: string): string => text.replace(/\[(?:([as])(\d+)\|)?([^\]]+)\]/g, (_, kind: 'a' | 's' | undefined, row: string, english: string) =>
  (kind && rowName(kind, row)) || word(english) || english);

function where(text: string): string {
  const [, dir, far] = /^(\w+), (\d+)y out$/.exec(text) ?? [];
  return dir ? fill(JA_WHERE, { dir: JA_DIRECTIONS[dir], n: far }) : JA_SIM['in the middle'];
}

function value(key: string, text: string, say: (text: string) => string | null): string {
  if (key === 'where') return where(text);
  if (key === 'dir') return JA_DIRECTIONS[text];
  if (key === 'role') return ROLE_SHORT[text];
  if (key === 'n' || key === 'm' || key === 'who' || key === 'v') return text;
  return say(text) ?? text;
}

function listed(table: Record<string, string>, text: string, say: (text: string) => string | null): string | null {
  const whole = table[text];
  if (whole !== undefined) return named(whole);
  for (const p of compiled(table)) {
    const found = p.test.exec(text);
    if (found) return fill(named(p.to), Object.fromEntries(p.keys.map((k, i) => [k, value(k, found[i + 1], say)])));
  }
  return null;
}

// Null for a text there is no translation of.
export const translated = (text: string): string | null => listed(JA_SIM, text, translated) ?? word(text) ?? null;

// A text of the scenario settings. Seats, numbers and signs say the same in Japanese.
const SEAT = `(?:MT|ST|H[12]|D[1-4]|${Object.keys(ROLE_SHORT).join('|')})`;
const SAME = new RegExp(`^(?:${SEAT}|\\b0x[0-9A-F]+\\b|[^A-Za-z])*$`), HOLDS = new RegExp(`^(${SEAT}) (.+)$`);
export function translatedSetting(text: string): string | null {
  // First, so that no pattern takes the words before a list of seats for one.
  const wrong = /^Can't happen: (.*)$/s.exec(text)?.[1];
  if (wrong) { const why = translatedSetting(wrong); return why && fill(JA_SETTINGS["Can't happen: {x}"], { x: why }); }
  const own = listed(JA_SETTINGS, text, translatedSetting);
  if (own !== null) return own;
  if (SAME.test(text)) return text;
  // "MT Headwind, D1 Tailwind"
  const seats = text.split(', ').map((part) => { const [, seat, has] = HOLDS.exec(part) ?? [], what = has && translatedSetting(has); return what ? `${seat} ${what}` : null; });
  return seats.includes(null) ? translated(text) : seats.join('、');
}
export const settingText = (text: string): string => (language() === 'ja' ? translatedSetting(text) ?? text : text);

// What the host has set, "Name: value".
export function translatedHost(line: string): string | null {
  const [, name, set] = /^(.*?): (.*)$/s.exec(line) ?? [], label = name && translatedSetting(name), what = set && translatedSetting(set);
  return label && what ? `${label}：${what}` : null;
}
export const hostText = (line: string): string => (language() === 'ja' ? translatedHost(line) ?? line : line);
// FluffySim names the type of what it can't put into words, and always says so, set or not.
export const isHostText = (line: string): boolean => !/: [\w.`]+(?:\[[^\]]+\])?\[\](?:\[\])?$/.test(line);

export const simText = (text: string): string => (language() === 'ja' ? translated(text) ?? text : text);

// Why somebody died: "Attack (reason; reason)".
export function cause(text: string): { text: string; missing: string[] } {
  const whole = JA_SIM[text];
  if (whole !== undefined) return { text: named(whole), missing: [] };
  const [, attack, reasons] = /^(.*?) \((.*)\)$/s.exec(text) ?? [null, text, ''], missing: string[] = [];
  const say = (part: string): string => { const own = translated(part); if (own === null) missing.push(part); return own ?? part; };
  // An attack without a name comes as its number.
  const name = /^\d+$/.test(attack) && reasons ? '' : say(attack);
  const why = reasons ? reasons.split('; ').filter((r) => r !== attack).map(say).join('、') : '';
  return { text: name && why ? `${name}（${why}）` : name || why, missing };
}

// A line of the event log.
export function eventText(line: string): string {
  if (language() !== 'ja') return line;
  const died = /^(\w+) died: (.*)$/s.exec(line);
  if (died) return fill(JA_SIM['{role} died'], { role: ROLE_SHORT[died[1]] ?? died[1], why: cause(died[2]).text });
  return simText(line);
}

export const dutyName = (english: string): string => (language() === 'ja' ? dutyOf(JA_DUTIES[english]) ?? english : english);

// "P2 Diamond Dust". The dump's list has names with the phase, the sim's catalogue without.
export function fightName(english: string): string {
  if (language() !== 'ja') return english;
  const [, phase, name] = /^(P\d+ )?(.*)$/.exec(english)!;
  return `${phase ?? ''}${name in JA_FIGHTS ? named(JA_FIGHTS[name]) : word(name) ?? name}`;
}

const squash = (s: string): string => s.replace(/\s/g, '').toLowerCase();
// A grade names its order only by FluffySim's label for it. In another language the order itself says it, without its place.
const orders = new Map<string, string>();
export function hearOrder(label: string, text: string): void { orders.set(squash(label), text); }
export function gradeTitle(title: string): string {
  if (language() !== 'ja') return title;
  const order = orders.get(squash(title));
  return order ? withoutPlace(simText(order)) : simText(title);
}
const withoutPlace = (text: string): string => text.replace(/[：（](?:中央|[東西南北]{1,2}(?:\d+m)?)）?$/, '');
