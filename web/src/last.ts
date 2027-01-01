// What was played last, for the next visit to open with.
const STORE = 'fsw.last';
export interface Last { fight?: string; strat?: string; role?: number }

export function readLast(text: string | null, seats = 8): Last {
  let saved: unknown;
  try { saved = JSON.parse(text ?? 'null'); } catch { return {}; }
  const { fight, strat, role } = (saved ?? {}) as Record<string, unknown>, found: Last = {};
  if (typeof fight === 'string') found.fight = fight;
  if (typeof strat === 'string') found.strat = strat;
  if (typeof role === 'number' && Number.isInteger(role) && role >= 0 && role < seats) found.role = role;
  return found;
}

// By name: a fight's strategies may be in another order by then.
export function lastStrat(last: Last, fight: { id: string; strats?: readonly string[] } | undefined): number | undefined {
  const n = fight && last.fight === fight.id && last.strat !== undefined ? (fight.strats ?? []).indexOf(last.strat) : -1;
  return n < 0 ? undefined : n;
}

export function loadLast(): Last { try { return readLast(localStorage.getItem(STORE)); } catch { return {}; } }
export function keepLast(last: Last): void { try { localStorage.setItem(STORE, JSON.stringify(last)); } catch { /* for this visit only */ } }
