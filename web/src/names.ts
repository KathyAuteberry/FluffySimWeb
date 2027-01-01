// The game's own names in the page's language. They come from the visitor's game (tools/Extract Names.cs), are
// never part of the page, and until they are there the English ones stand.
import { language, retell } from './i18n.ts';
import { spoken } from './plain.ts';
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
// What is said in the fights, in the page's language (tools/Extract Lines.cs).
export interface GameLines { talk: Record<string, string>; yell: Record<string, string>; stays: Record<string, number>; name: Record<string, string> }
const SILENT: GameLines = { talk: {}, yell: {}, stays: {}, name: {} };
let lines = SILENT;
export function useLines(given: GameLines | null): void { lines = given ?? SILENT; }
// Empty where the game has no text at the row, or the files were made before this.
export const lineText = (kind: 'talk' | 'yell', row: number): string => spoken(lines[kind][row] ?? '');
// UNVERIFIED: 4 s for the yells whose row gives no time.
export const yellStays = (row: number): number => lines.stays[row] || 4;
export const speakerName = (row: number): string => { const name = spoken(lines.name[row] ?? ''); return name.charAt(0).toUpperCase() + name.slice(1); };

export const haveNames = (): boolean => names !== EMPTY;

async function file<T>(name: string): Promise<T | null> {
  try {
    const r = await fetch(`${import.meta.env?.BASE_URL ?? '/'}assets/${name}.json`);
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) return await r.json() as T;
  } catch { /* not extracted yet */ }
  return null;
}

// Asked again when the language changes and when an extraction has added files.
export async function loadNames(): Promise<void> {
  const asked = wanted = language();
  const [got, said] = await Promise.all([asked === 'en' ? null : file<GameNames>(`names/${asked}`), file<GameLines>(`lines/${asked}`)]);
  if (wanted !== asked) return;
  useLines(said);
  if (asked === 'en') { useNames(null); return; }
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
