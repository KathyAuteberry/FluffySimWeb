import * as THREE from 'three';
import type { Anchor, Effect, VfxSystem } from './vfx';

// What a shared group's timeline tells an effect: its place in the group, the frame, what, and which trigger.
export type Step = [place: number, frame: number, what: number, trigger: number];
export type GroupPlays = Record<string, { Faded: number; Do: Step[] }>; // By state bit (tools/Extract/MapStates.cs).
export interface PlacedEffect { sub: number; path: string; position: number[]; rotation: number[]; scale: number[] }

export const BEGIN = 0;
const END = 1, FIRE = 2;

// The bits of a change to play: its timeline, or the state it leaves where the group has no such timeline.
export function played(plays: GroupPlays, timeline: number, state: number): string[] {
  const has = (bits: number): string[] => Object.keys(plays).filter((bit) => bits & Number(bit));
  const own = has(timeline);
  return own.length ? own : has(state);
}

// The effects of the arena's shared groups and of event objects. A group's timelines steer effects that go on
// running from one state to the next: a tower lights up by a trigger in an effect that started seconds before.
export class EffectGroups {
  private readonly running = new Map<string, Map<number, Held>>();
  private readonly waiting: { at: number; group: string; step: Step; begin: () => Held | null }[] = [];
  private clock = 0;

  constructor(private readonly vfx: VfxSystem) {}

  // settled: what the bits leave behind, at once. afresh: an effect that was told something and is started again
  // begins anew, as a tower does that somebody leaves; otherwise every step back in would light it once more.
  play(group: string, plays: GroupPlays, bits: string[], place: (sub: number) => { path: string; anchor: Anchor } | null, settled = false, afresh = false): void {
    if (afresh) for (const [sub, e] of this.running.get(group) ?? []) if (e.lit && bits.some((bit) => plays[bit]?.Do.some((s) => s[0] === sub && s[2] === BEGIN))) { e.stop(); this.running.get(group)!.delete(sub); }
    const steps = bits.flatMap((bit) => plays[bit]?.Do ?? []).sort((a, b) => a[1] - b[1]);
    // UNVERIFIED: of an earlier timeline only what it would still have started is dropped.
    for (let i = this.waiting.length - 1; i >= 0; i--) if (this.waiting[i].group === group && this.waiting[i].step[2] === BEGIN) this.waiting.splice(i, 1);
    const begin = (sub: number) => (): Held | null => { const e = place(sub); return e && new Held(this.vfx, e.path, e.anchor, group, sub); };
    if (!settled) { for (const step of steps) this.waiting.push({ at: this.clock + step[1] / 30, group, step, begin: begin(step[0]) }); this.update(0); return; }
    for (const sub of new Set(steps.map((s) => s[0]))) {
      const own = steps.filter((s) => s[0] === sub), last = own.map((s) => s[2]).lastIndexOf(END);
      for (const step of own.slice(Math.max(0, last))) this.tell(group, step, begin(sub));
    }
  }

  private tell(group: string, [sub, , what, trigger]: Step, begin: () => Held | null): void {
    let held = this.running.get(group);
    if (!held) this.running.set(group, held = new Map());
    const e = held.get(sub);
    if (what === BEGIN) {
      // UNVERIFIED: starting one that runs changes nothing.
      if (e?.running) return;
      const started = begin();
      if (started) held.set(sub, started);
    } else if (what === END) { e?.stop(); held.delete(sub); } else if (what === FIRE) e?.fire(trigger);
  }

  has(group: string): boolean { return this.running.has(group); }

  update(dt: number): void {
    this.clock += dt;
    for (let i = 0; i < this.waiting.length;) {
      if (this.waiting[i].at > this.clock) { i++; continue; }
      const [w] = this.waiting.splice(i, 1);
      this.tell(w.group, w.step, w.begin);
    }
  }

  end(group: string): void {
    for (const e of this.running.get(group)?.values() ?? []) e.stop();
    this.running.delete(group);
    for (let i = this.waiting.length - 1; i >= 0; i--) if (this.waiting[i].group === group) this.waiting.splice(i, 1);
  }

  clear(which = ''): void { for (const group of new Set([...this.running.keys(), ...this.waiting.map((w) => w.group)])) if (group.startsWith(which)) this.end(group); }
}

// An effect that can be told things before its file is here.
class Held {
  private effect: Effect | null = null;
  private stopped = false;
  private readonly fired: number[] = [];
  lit = false;

  constructor(vfx: VfxSystem, readonly path: string, anchor: Anchor, group: string, sub: number) {
    void vfx.spawn(path, anchor).then((e) => {
      if (!e) return;
      if (this.stopped) { vfx.remove(e); return; }
      this.effect = e;
      e.stack = { on: `${group}@${anchor.position(new THREE.Vector3()).toArray().map((v) => v.toFixed(2)).join()}`, turn: sub };
      for (const n of this.fired) e.fire(n);
    });
  }

  get running(): boolean { return !this.stopped && !this.effect?.ended; }
  fire(n: number): void { this.lit = true; if (this.effect) this.effect.fire(n); else this.fired.push(n); }
  stop(): void { this.stopped = true; this.effect?.stop(); }
}
