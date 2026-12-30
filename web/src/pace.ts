// How far a wait has come and how long it still takes, from the pace of its last seconds: a fight's first
// seconds are the slowest to rehearse, so the pace since the start would promise too long a wait.
const WINDOW = 4000, SOONEST = 1500;

export class Pace {
  private readonly seen: { at: number; part: number }[] = [];
  private most = 0;
  private readonly part: () => number | null;

  // `part`: from 0 to 1, null while nobody can tell.
  constructor(part: () => number | null) { this.part = part; }

  look(now = performance.now()): { percent: number; seconds: number | null } | null {
    const part = this.part();
    if (part === null) return null;
    this.most = Math.max(this.most, Math.min(1, part));
    this.seen.push({ at: now, part: this.most });
    while (this.seen.length > 2 && now - this.seen[1].at >= WINDOW) this.seen.shift();
    const first = this.seen[0], took = now - first.at, came = this.most - first.part;
    // More can turn up until the very end, so it never says 100.
    const percent = Math.min(99, Math.floor(this.most * 100));
    return { percent, seconds: took < SOONEST || came <= 0 || percent === 99 ? null : Math.max(1, Math.round((1 - this.most) * took / came / 1000)) };
  }
}
