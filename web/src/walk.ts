// Where the page draws the player. The sim answers a frame or two after it is asked, and not evenly, so
// drawn as it answers a run goes in steps. It is drawn instead where the sim will put it once it has heard
// everything already sent: no further ahead than that, and exactly there when standing.

// Part of a run the sim was sent, or will be sent next: seconds, wished direction (its length the share of
// run speed) and facing (NaN: the way it runs).
export interface Sent { dt: number; x: number; z: number; facing: number }
export interface Placed { x: number; z: number; rot: number; pace?: number }

const RUN = 6.5; // FluffySim's AiManager.RunSpeed.
// More than Sprint gives: whatever moves the player this fast isn't their own feet.
const FASTEST = 1.6 * RUN;
// What is left of a wrong guess goes in about this many seconds, unless it is too far to have been a guess.
const SETTLE = 0.04, FAR = 0.5;
// UNVERIFIED against retail: how fast a character turns round, radians a second. The sim turns at once, and
// so does its judging of gazes; half a turn is drawn in 0.16 s.
const TURN = 20;

export const turned = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const heading = (s: Sent): number => (Number.isNaN(s.facing) ? (s.x || s.z ? Math.atan2(s.x, s.z) : NaN) : s.facing);

// Frames the sim is too busy to hear of yet, made into one that ends where they do. Sent with the newest
// keys alone, a key let go meanwhile took back the last steps of the run.
export class Steps {
  private dt = 0;
  private x = 0;
  private z = 0;
  private facing = NaN;
  private readonly longest: number;

  constructor(longest: number) { this.longest = longest; }

  add(s: Sent): void {
    const dt = Math.min(s.dt, this.longest - this.dt), h = heading(s);
    this.dt += dt;
    this.x += s.x * dt;
    this.z += s.z * dt;
    if (!Number.isNaN(h)) this.facing = h;
  }

  sum(): Sent { return { dt: this.dt, x: this.dt ? this.x / this.dt : 0, z: this.dt ? this.z / this.dt : 0, facing: this.facing }; }

  take(): Sent {
    const sum = this.sum();
    this.dt = this.x = this.z = 0;
    this.facing = NaN;
    return sum;
  }
}

export class Walk {
  private seen: { x: number; z: number } | null = null;
  private at: Placed | null = null;
  // Metres a second at full input, as the sim last granted it: Sprint, Heavy, stuns and slow motion are in it.
  private rate = RUN;
  // Moved by something else, or not allowed to turn: drawn as the sim says.
  private carried = false;
  private refused = false;

  reset(): void { this.seen = this.at = null; this.rate = RUN; this.carried = this.refused = false; }

  // `answered`: what the newest snapshot has taken in since the last look, null if it is the same one.
  // `underway`: what it has not, the newest last. `speed`: how fast the sim's clock runs.
  place(me: { x: number; z: number; rot: number }, dt: number, answered: Sent | null, underway: Sent[], speed: number, paused: boolean): Placed {
    if (answered && !paused) this.learn(me, answered, speed);
    if (!this.seen || answered) this.seen = { x: me.x, z: me.z };
    const ahead = paused || this.carried ? [] : underway, now = ahead.at(-1);
    let { x, z } = me, rot = me.rot;
    for (const s of ahead) {
      x += s.x * this.rate * s.dt;
      z += s.z * this.rate * s.dt;
      const h = heading(s);
      if (!this.refused && !Number.isNaN(h)) rot = h;
    }
    const was = this.at ?? { x, z, rot };
    if (this.at && !this.carried) {
      const offX = was.x + (now?.x ?? 0) * this.rate * dt - x, offZ = was.z + (now?.z ?? 0) * this.rate * dt - z;
      if (Math.hypot(offX, offZ) < FAR) { const left = Math.exp(-dt / SETTLE); x += offX * left; z += offZ * left; }
    }
    const turn = turned(was.rot, rot);
    if (Math.abs(turn) > TURN * dt) rot = was.rot + Math.sign(turn) * TURN * dt;
    return this.at = { x, z, rot, pace: this.carried ? undefined : now ? Math.hypot(now.x, now.z) * this.rate : 0 };
  }

  private learn(me: { x: number; z: number; rot: number }, sent: Sent, speed: number): void {
    const h = heading(sent);
    this.refused = !Number.isNaN(h) && Math.abs(turned(h, me.rot)) > 0.05;
    if (!this.seen) return;
    const dx = me.x - this.seen.x, dz = me.z - this.seen.z, share = Math.hypot(sent.x, sent.z), wished = share * sent.dt;
    if (wished < 1e-5) { this.carried = Math.hypot(dx, dz) > 0.005; return; }
    const along = (dx * sent.x + dz * sent.z) / share, aside = Math.abs(dx * sent.z - dz * sent.x) / share, rate = along / wished;
    this.carried = aside > 0.02 || along < -0.005 || rate > FASTEST * Math.max(1, speed);
    if (!this.carried) this.rate = Math.max(0, rate);
  }
}
