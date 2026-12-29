// The game's own words without what they are marked up with: tags, control characters, and private characters
// only its font has. Where a tag stood for a word the extractor couldn't fill in, the sentence around the
// hole says nothing and goes.
const HOLE = /  |^[.,]| [.,](?:\s|$)| 's /;

export const clean = (text: string): string =>
  text.replace(/<[^<>]*>/g, '').replace(/[\u00ad\ue000-\uf8ff\ufffd]/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();

export function plain(text: string): string {
  return clean(text).split('\n').map((line) => line.trim().split(/(?<=[.!?]) (?=\S)/).filter((s) => !HOLE.test(s)).join(' ')).filter(Boolean).join('\n');
}

export function timeLeft(seconds: number): string {
  const s = Math.ceil(seconds);
  return s <= 0 ? '' : s < 60 ? `${s} s left` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''} left`;
}
