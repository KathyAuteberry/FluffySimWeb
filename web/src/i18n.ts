// The page's language. English is written in the code and in index.html; every other language is a list from
// the English text to its own (ja.ts), and what a list lacks stays English.
import { JA } from './ja.ts';

export type Language = 'en' | 'ja';
export const LANGUAGES: readonly [Language, string][] = [['en', 'English'], ['ja', '日本語']];
const TEXTS: Record<Language, Record<string, string>> = { en: {}, ja: JA };
const STORE = 'fsw.language';

// Also runs in Node, for the tests.
const page = typeof document === 'undefined' ? null : document;
const known = (l: string | null | undefined): Language | undefined => LANGUAGES.find(([id]) => id === l?.toLowerCase().split('-')[0])?.[0];

function first(): Language {
  if (!page) return 'en';
  try { const kept = known(localStorage.getItem(STORE)); if (kept) return kept; } catch { /* no storage */ }
  for (const l of navigator.languages) { const have = known(l); if (have) return have; }
  return 'en';
}

let now = first();
const heard = new Set<() => void>();
if (page) page.documentElement.lang = now;

export const language = (): Language => now;

// Runs `f` now and whenever the language changes.
export function live(f: () => void): void { heard.add(f); f(); }
// As live, but not now.
export function onLanguage(f: () => void): void { heard.add(f); }
// Something else the texts are made of has come: the game's own names.
export function retell(): void { for (const f of heard) f(); }

export function setLanguage(l: Language): void {
  if (l === now) return;
  now = l;
  if (page) {
    page.documentElement.lang = l;
    try { localStorage.setItem(STORE, l); } catch { /* for this visit only */ }
  }
  retell();
}

type Values = Record<string, string | number>;
export const fill = (text: string, values?: Values): string => (values ? text.replace(/\{(\w+)\}/g, (whole, k: string) => (k in values ? String(values[k]) : whole)) : text);

// The text in the page's language, with {name} filled in.
export const t = (english: string, values?: Values): string => fill(TEXTS[now][english] ?? english, values);

const squeeze = (s: string): string => s.replace(/\s+/g, ' ').trim();
const ATTRIBUTES = ['title', 'placeholder', 'aria-label'] as const;

// Keeps what index.html says in the page's language: each text and hint on its own, and an element marked data-t as
// one piece, tags included. Texts the page has replaced meanwhile are left alone.
export function translatePage(root: HTMLElement): void {
  const parts: (() => void)[] = [];
  const has = (key: string): boolean => LANGUAGES.some(([l]) => key in TEXTS[l]);
  for (const e of root.querySelectorAll<HTMLElement>('*'))
    for (const a of ATTRIBUTES) {
      const key = squeeze(e.getAttribute(a) ?? '');
      if (has(key)) parts.push(() => e.setAttribute(a, t(key)));
    }
  for (const e of root.querySelectorAll<HTMLElement>('[data-t]')) {
    const key = squeeze(e.innerHTML);
    parts.push(() => { e.innerHTML = t(key); });
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const text = n, key = squeeze(text.data);
    if (!has(key) || text.parentElement?.closest('[data-t]')) continue;
    let mine = text.data;
    const [, before, after] = /^(\s*)[^]*?(\s*)$/.exec(mine)!;
    parts.push(() => { if (text.data === mine) text.data = mine = before + t(key) + after; });
  }
  live(() => { for (const p of parts) p(); });
}

// A select that changes the language; every one on the page shows the same.
export function languageMenu(select: HTMLSelectElement): void {
  select.replaceChildren(...LANGUAGES.map(([id, name]) => Object.assign(document.createElement('option'), { value: id, textContent: name, lang: id })));
  select.addEventListener('change', () => setLanguage(select.value as Language));
  live(() => { select.value = now; });
}
