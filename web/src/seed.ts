// The seed a run is dealt from. An empty field takes a new one for every start, as in the plugin; a number in it
// is kept until it is taken out.
const HIGHEST = 999_999;

export class Seeds {
  // The last run's.
  last: number | null = null;

  private readonly random: () => number;
  constructor(random: () => number = Math.random) { this.random = random; }

  static pinned(field: string): number | null { const n = field.trim() === '' ? NaN : Number(field); return Number.isFinite(n) ? n | 0 : null; }

  // `same`: the last run once more, whatever the field says.
  next(field: string, same = false): number {
    if (same && this.last !== null) return this.last;
    const pinned = Seeds.pinned(field);
    if (pinned !== null) return pinned;
    let n: number;
    do n = 1 + Math.floor(this.random() * HIGHEST); while (n === this.last);
    return n;
  }
}
