// The game's own names in the page's language. They come from the visitor's game (tools/Extract Names.cs), are
// never part of the page, and until they are there the English ones stand.
import { language, retell } from './i18n.ts';
import { JA_NAMES, JA_ROWS } from './ja-sim.ts';

export interface GameNames {
  action: Record<string, string>; status: Record<string, string>; about: Record<string, string>; job: Record<string, string>;
  duty: Record<string, string>; npc: Record<string, string>; word: Record<string, string>;
}

const EMPTY: GameNames = { action: {}, status: {}, about: {}, job: {}, duty: {}, npc: {}, word: {} };
let names = EMPTY, wanted = '';
// What a name heard together with its row turned out to be: some English names stand for several things.
const heard = new Map<string, string>();

export function useNames(given: GameNames | null): void { names = given ?? EMPTY; heard.clear(); }
export const haveNames = (): boolean => names !== EMPTY;

// Asked again when the language changes and when an extraction has added files.
export async function loadNames(): Promise<void> {
  const asked = wanted = language();
  if (asked === 'en') { useNames(null); return; }
  let got: GameNames | null = null;
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}assets/names/${asked}.json`);
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) got = await r.json();
  } catch { /* not extracted yet */ }
  if (wanted !== asked) return;
  useNames(got);
  retell();
}

function byRow(list: Record<string, string>, row: number, english: string): string {
  if (!haveNames()) return english;
  const own = list[row];
  if (own && english) heard.set(english, own);
  return own ?? word(english) ?? english;
}

// The server sends some names with the fight, so the files have no text at their row: then the same words elsewhere in the game.
export const actionName = (row: number, english: string): string => byRow(names.action, row, english);
export const statusName = (row: number, english: string): string => byRow(names.status, row, english);
export const statusAbout = (row: number): string | undefined => names.about[row];
export const jobName = (row: number, english: string): string => names.job[row] ?? english;
export const npcName = (english: string): string => names.npc[english] ?? word(english) ?? english;
export const dutyOf = (territory: number): string | undefined => names.duty[territory];
export const word = (english: string): string | undefined => heard.get(english) ?? names.word[english] ?? names.npc[english]
  ?? (language() === 'ja' ? names.action[JA_ROWS[english]] ?? JA_NAMES[english] : undefined);
export const rowName = (kind: 'a' | 's', row: string): string | undefined => (kind === 'a' ? names.action : names.status)[row];
