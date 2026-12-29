// Which place on the bar each button has. What the player moved is kept for a role, by button: a tank's
// jobs share the places of what they share, and each keeps those of its own.
// As long as the longest bar, a Warrior’s, so that no bar takes a second row by itself.
export const ROW = 13, PLACES = 2 * ROW;
export type Places = Record<string, number>;

// The buttons by place, null for a free one. A button without a place of its own, or whose place another
// took, goes to the first free one.
export function arrange(ids: string[], places: Places): (string | null)[] {
  const bar: (string | null)[] = Array(Math.max(PLACES, ids.length)).fill(null), rest: string[] = [];
  for (const id of ids) {
    const place = places[id];
    if (Number.isInteger(place) && place >= 0 && place < PLACES && bar[place] === null) bar[place] = id;
    else rest.push(id);
  }
  for (const id of rest) bar[bar.indexOf(null)] = id;
  return bar;
}

// After what is on one place is dropped on another: the two change places. Every button there is keeps
// where it stands now, so that one that comes later can't push it.
export function move(ids: string[], places: Places, from: number, to: number): Places {
  const bar = arrange(ids, places);
  if (from === to || !bar[from] || bar[to] === undefined) return places;
  [bar[from], bar[to]] = [bar[to], bar[from]];
  return { ...places, ...Object.fromEntries(bar.flatMap((id, n) => (id ? [[id, n]] : []))) };
}

export function readPlaces(text: string | null): Record<string, Places> {
  try {
    const all = Object.entries((JSON.parse(text ?? '{}') ?? {}) as Record<string, unknown>).filter(([, p]) => p && typeof p === 'object');
    return Object.fromEntries(all.map(([role, p]) => [role, Object.fromEntries(Object.entries(p as Places).filter(([, n]) => Number.isInteger(n)))]));
  } catch { return {}; }
}
