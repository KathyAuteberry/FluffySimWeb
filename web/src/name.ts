// As long as a character's name can be in the game: 20 letters and the space.
export const LONGEST_NAME = 21;

export function playerName(typed: string): string {
  // Cut in the middle, a character of two halves would leave the first behind.
  return typed.trim().slice(0, LONGEST_NAME).replace(/[\ud800-\udbff]$/, '').trim() || 'Player';
}
