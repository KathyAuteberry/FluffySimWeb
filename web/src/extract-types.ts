import type { Kept } from './plan';

// A game file: the player's own File, or (development only) a URL served with range requests.
export interface GameFile { path: string; file?: File; url?: string; size?: number }

// Shared by the page and its extraction worker. Each item is made and stored on its own, in this order.
export interface ExtractRequest {
  files: GameFile[]; recipe: unknown;
  items: { id: string; replaces: boolean }[];
  // What the records say besides the item: fingerprints by item, the list's code and game version, the visitor's version.
  prints: Record<string, string>; code: string; ref: string; game: string;
}
export type ExtractMessage =
  | { kind: 'log'; line: string }
  | { kind: 'waiting'; on: boolean }
  | { kind: 'kept'; items: Kept[] }
  // `rest`: the first item left for a fresh worker, this one's memory being used up.
  | { kind: 'done'; error: string; full?: boolean; failed: string[]; rest?: number };

// Begins the error when the archives couldn't even be opened.
export const UNREADABLE = 'unreadable: ';
