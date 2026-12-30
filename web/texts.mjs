// Every English text the page says through t(), and what index.html holds: for the test of the translations.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = import.meta.dirname;
const LITERAL = /'((?:[^'\\\n]|\\.)*)'/g;
const literals = (code) => [...code.matchAll(LITERAL)].map((m) => m[1].replace(/\\(.)/g, '$1'));

// The first argument of each t(…), up to the comma that ends it.
function* calls(code) {
  for (const { index } of code.matchAll(/(?<![\w.])t\(/g)) {
    let depth = 0, quote = '';
    for (let i = index + 2; i < code.length; i++) {
      const c = code[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
      if (c === "'" || c === '`') quote = c;
      else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c) && depth-- === 0 || c === ',' && depth === 0) { yield code.slice(index + 2, i); break; }
    }
  }
}
// In `a === 'x' ? 'One' : 'Two'` only what comes after the condition is said.
const said = (argument) => argument.replace(/[!=]==? '[^']*'/g, '');

// Lists whose entries are said later, by file, and which of an entry's strings are texts.
const LISTS = { 'learn.ts': ['GRADES', 'CUES', 'graded', 'kinds', 'const [title, tone]'], 'hotbar.ts': ['WHAT', 'AIM'], 'keys.ts': ['GENERAL'], 'start.ts': ['TROUBLE', 'const why'], 'library-ui.ts': ['STATE', 'const text = '], 'hud.ts': ['const banner'] };
const isText = (s) => /[A-Z][a-z].*|\w+ \w+/.test(s) && !/^[A-Z][a-z]+[A-Z]\w+$|^(Key|Arrow|Page|Ctrl|move\.|camera\.|strafe\.)/.test(s);

export function pageTexts() {
  const texts = new Map();
  const add = (text, from) => { if (text) texts.set(text, from); };
  for (const file of readdirSync(join(root, 'src')).filter((f) => f.endsWith('.ts') && !/^(ja|ja-sim|ja-settings|i18n)\.ts$/.test(f))) {
    const code = readFileSync(join(root, 'src', file), 'utf8');
    for (const argument of calls(code)) for (const text of literals(said(argument))) add(text, file);
    for (const list of LISTS[file] ?? []) {
      const at = code.search(new RegExp(list.startsWith('const') ? list.replace(/[[\]]/g, '\\$&') : `const ${list}\\b`));
      if (at < 0) throw new Error(`${file} has no ${list} any more: see texts.mjs`);
      const end = code.indexOf(list.startsWith('const') || !/^[A-Z]/.test(list) ? ';\n' : '\n', at), block = /^[A-Z]/.test(list) && !/;\s*$/.test(code.slice(at, end)) ? code.slice(at, code.indexOf('\n}', at) < 0 || code.indexOf('\n]', at) >= 0 && code.indexOf('\n]', at) < code.indexOf('\n}', at) ? code.indexOf('\n]', at) : code.indexOf('\n}', at)) : code.slice(at, end);
      for (const text of literals(said(block))) if (isText(text)) add(text, `${file} ${list}`);
    }
  }
  for (const text of htmlTexts()) add(text, 'index.html');
  return texts;
}

const squeeze = (s) => s.replace(/\s+/g, ' ').trim();
// As translatePage finds them.
export function htmlTexts() {
  let html = readFileSync(join(root, 'index.html'), 'utf8').replace(/^[^]*<body>|<script[^]*$/g, '');
  const found = [];
  html = html.replace(/<p data-t>([^]*?)<\/p>/g, (_, inner) => { found.push(squeeze(inner)); return ''; });
  for (const [, , text] of html.matchAll(/ (title|placeholder|aria-label)="([^"]*)"/g)) found.push(squeeze(text));
  for (const text of html.replace(/<[^>]*>/g, '\0').split('\0')) if (/[A-Za-z]{2}/.test(text)) found.push(squeeze(text));
  return found.filter((t) => !['FluffySim', 'Web', 'Esc'].includes(t));
}
