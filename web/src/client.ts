import { lineText, yellStays } from './names';
import type { Acted, Actor, Packet } from './types';
import { ROLES } from './roles';

const NO_TARGET = 0xE0000000;

export interface NativeTether { id: number; target: number; }
// An effect on an actor, by its Lockon row or its file. It plays to its own end; one that has none goes
// `after`, unless the sim attached it itself: that one stays until the sim takes off `vfx`.
export interface Lockon { actor: number; id?: number; path?: string; vfx?: number; after: number; until: number; }
// kind: the list of the game's lines (names.ts) its row is in. speaker: a BNpcName row.
export interface Talk { kind: 'talk' | 'yell'; row: number; speaker: number; until: number; }
export interface Fired { actor: number; action: number; x: number; y: number; z: number; rot: number; target: number | null; targets: number[] }
export interface GroundVfx { id: number; x: number; y: number; z: number; key: number; }

// The client's own warp (warp/warp_start) begins this long after the change that asks for it, read off a capture and a
// recording of one boss (UNVERIFIED for others), and has faded its actor out within its 40 frames.
const WARP_OUT = 7737, WARP_DELAY = 1.25, WARP_SECONDS = 40 / 30;

// Client-side state built from FluffySim's multiplayer packets: what the fakes keep no record of.
// The same packets reach an in-game peer, so this grows into the web peer's whole world model.
export class PacketClient {
  readonly tethers = new Map<number, NativeTether>();
  // One actor can wear several at once.
  readonly lockons = new Map<string, Lockon>();
  private marked = 0;
  // VFX-sheet effects placed on the ground, not yet handed to the scene.
  readonly ground: GroundVfx[] = [];
  private groundKey = 0;
  // Party signs: Marker sheet row - 1 (FluffySim's Sign) → the marked object.
  readonly signs = new Map<number, number>();
  talk: Talk | null = null;
  weather = { id: 0, since: 0 };
  // Actor → when it began to slide over an icy floor.
  readonly slides = new Map<number, number>();
  // Map-effect slot → its state bits (FluffySim's MapEffect: 4 hidden, anything else shown).
  readonly mapEffects = new Map<number, number>();
  mapVersion = 0;
  // Half-way through a map effect's fade between two looks of the arena, which the page makes in one step.
  fadeSeconds: (slot: number, timeline: number) => number = () => 0;
  private readonly turning = new Map<number, { state: number; at: number }>();
  // The timelines map effects asked for since the scene last looked: a packet's upper half names one bit
  // to play once, its lower half the state that stays.
  // Timelines the arena's shared groups began to play; `settled` ones began before the fight did.
  // A map effect's timeline to play, and the state it leaves behind. settled: the state alone, as it is.
  readonly mapPlays: { slot: number; timeline: number; state: number; settled?: boolean }[] = [];
  readonly beats: { object: number; timeline: number; state: number; over?: boolean; set?: boolean }[] = [];
  // What each actor resolved or was told to play since the scene last looked, as names of model clips.
  private readonly clips = new Map<number, string[]>();
  // Actor → its ModelState, which picks the pose it idles in.
  readonly modelStates = new Map<number, number>();
  // Which switched parts a boss's model shows (its blades, its collar), as FluffySim orders them: see shownParts.
  readonly partFlags = new Map<number, number>();
  // Actor → by slot, the animation state (the glow of its materials) it is in, and since when.
  readonly glowing = new Map<number, { state: number; at: number }[]>();
  // BNpcState row → the ModelState it sets.
  stateOf: (row: number) => number = () => 0;
  // Whether the client warps an actor out by itself when it takes a BNpcState row.
  warpsOut: (row: number) => boolean = () => false;
  // Who is about to warp out so, and when. Until it is gone the actor keeps the form it had.
  readonly warping = new Map<number, { at: number; begun: boolean }>();
  // Every action resolved since the scene last looked, for their timelines' effects.
  readonly fired: Fired[] = [];

  // Who was told to fade away.
  readonly leaving: number[] = [];

  // Animations a scenario played on an actor by number, for their effects and fades.
  readonly played: { actor: number; timeline: number }[] = [];

  takeClips(actor: number): string[] {
    const list = this.clips.get(actor);
    if (!list) return [];
    this.clips.delete(actor);
    return list;
  }

  private play(actor: number, timeline: number): void { this.animate(actor, `tl_${timeline}`); this.played.push({ actor, timeline }); }

  private animate(actor: number, clip: string): void { this.clips.set(actor, [...this.clips.get(actor) ?? [], clip].slice(-4)); }

  // The player's own action, which the sim resolves without a packet.
  act({ actor, action, target, at, targets }: Acted): void {
    this.animate(actor, `act_${action}`);
    const [x, y, z] = at ?? [0, 0, 0];
    this.fired.push({ actor, action, x, y, z, rot: 0, target: target ?? null, targets });
  }

  mark(what: { actor: number; id?: number; path?: string; vfx?: number }): void {
    this.unmark((l) => l.actor === what.actor && l.id === what.id && l.path === what.path);
    this.lockons.set(`lockon:${++this.marked}`, { ...what, after: this.clock + 6, until: what.vfx ? Infinity : this.clock + 30 });
  }

  private unmark(which: (l: Lockon) => boolean): void { for (const [key, l] of this.lockons) if (which(l)) this.lockons.delete(key); }

  clock = 0;

  // A line the visitor's files don't have leaves no trace.
  private say(kind: Talk['kind'], row: number, speaker: number, until: number): void {
    if (lineText(kind, row)) this.talk = { kind, row, speaker, until };
  }

  reset(): void { this.partFlags.clear(); this.tethers.clear(); this.slides.clear(); this.lockons.clear(); this.signs.clear(); this.mapEffects.clear(); this.mapPlays.length = this.beats.length = 0; this.turning.clear(); this.clips.clear(); this.modelStates.clear(); this.warping.clear(); this.fired.length = 0; this.played.length = this.leaving.length = 0; this.ground.length = 0; this.mapVersion++; this.talk = null; this.weather = { id: 0, since: 0 }; this.turns.clear(); }

  // FluffySim's PacketActor: 1-8 are party seats in PartyRole order, 9 the receiving player,
  // anything above a spawned object's own id.
  private readonly seatIds = new Map<number, number>();

  private readonly turns = new Turns();

  setParty(actors: Actor[]): void {
    this.turns.actors = actors;
    this.seatIds.clear();
    for (const a of actors) {
      if (a.role) this.seatIds.set(1 + ROLES.indexOf(a.role as never), a.id);
      if (a.player) this.seatIds.set(9, a.id);
    }
  }

  private id(actor: number): number { return this.seatIds.get(actor) ?? actor; }

  apply(packets: Packet[], clock: number): void {
    this.clock = clock;
    for (const p of packets) {
      switch (p.k) {
        // In a session the duty changes without this page asking for it.
        case 'newStay': this.reset(); break;
        case 'control': this.control(this.id(p.Actor as number), p.Category as number, p.Args as number[], this.id(p.ArgActor as number), p.Vfx as number | undefined); break;
        // Those without an actor lie on the ground, and the snapshot has them.
        case 'staticVfx': if (p.Actor) this.mark({ actor: this.id(p.Actor as number), path: p.Path as string, vfx: p.Id as number }); break;
        case 'removeStaticVfx': if (p.Actor) this.unmark((l) => l.vfx === p.Id); break;
        case 'controlTarget': this.control(this.id(p.Actor as number), p.Category as number, p.Args as number[], this.id(p.Target as number)); break;
        case 'npc': {
          this.modelStates.set(p.Actor as number, p.ModelState as number);
          this.partFlags.set(p.Actor as number, (p.InitialModeAttributeFlags as number | undefined) ?? 0);
          this.glowing.delete(p.Actor as number);
          const packed = (p.AnimationState as number | undefined) ?? 0;
          for (const slot of [0, 1]) this.setGlow(p.Actor as number, slot, packed >> (slot * 4) & 15);
          break;
        }
        case 'despawn': this.glowing.delete(p.Actor as number); this.modelStates.delete(p.Actor as number); this.partFlags.delete(p.Actor as number); this.tethers.delete(this.id(p.Actor as number)); this.unmark((l) => l.actor === this.id(p.Actor as number)); break;
        case 'effect': {
          const actor = this.id(p.Actor as number);
          this.animate(actor, `act_${p.ActionId}`);
          const target = this.id(p.AnimationTarget as number);
          const targets = ((p.Targets as { Target: number }[] | null) ?? []).map((t) => this.id(t.Target)).filter((t) => t && t !== NO_TARGET);
          if (this.fired.length < 64) this.fired.push({
            actor, action: p.ActionId as number, x: p.X as number, y: p.Y as number, z: p.Z as number, rot: p.Rotation as number,
            target: target && target !== NO_TARGET && target !== actor ? target : null, targets,
          });
          break;
        }
        case 'mapSnapshot':
          this.mapEffects.clear();
          this.turning.clear();
          (p.States as number[]).forEach((state, slot) => { this.mapEffects.set(slot, state); this.mapPlays.push({ slot, timeline: state, state, settled: true }); });
          this.mapVersion++;
          break;
        case 'mapEffect':
          this.mapPlays.push({ slot: p.Index as number, timeline: (p.PacketFlags as number) >>> 16, state: (p.PacketFlags as number) & 0xFFFF });
          this.turning.set(p.Index as number, { state: (p.PacketFlags as number) & 0xFFFF, at: clock + this.fadeSeconds(p.Index as number, (p.PacketFlags as number) >>> 16) / 2 });
          this.turnArena(clock);
          break;
        case 'weather': if (this.weather.id !== p.WeatherId) this.weather = { id: p.WeatherId as number, since: clock }; break;
        case 'battleTalk': this.say('talk', p.TextId as number, p.SpeakerNameId as number, clock + (p.DurationMs as number) / 1000); break;
        case 'npcYell': this.say('yell', p.YellId as number, p.NameId as number, clock + yellStays(p.YellId as number)); break;
      }
    }
    for (const p of packets) if (p.k === 'setPos' || p.k === 'npc') this.turns.placed.add(p.Actor as number);
    this.unmark((l) => l.until < clock);
    if (this.talk && this.talk.until < clock) this.talk = null;
  }

  // Once a frame, after what the frame's packets said.
  turn(clock: number): void {
    for (const [actor, w] of this.warping) {
      if (!w.begun && clock >= w.at) { w.begun = true; this.play(actor, WARP_OUT); }
      if (clock >= w.at + WARP_SECONDS) this.warping.delete(actor);
    }
    this.turns.step(clock);
    this.turnArena(clock);
  }

  // Gives each piece of the arena its new state once its time has come.
  private turnArena(clock: number): void {
    for (const [slot, t] of this.turning) {
      if (t.at > clock) continue;
      this.turning.delete(slot);
      this.mapEffects.set(slot, t.state);
      this.mapVersion++;
    }
  }

  private setGlow(actor: number, slot: number, state: number): void {
    if (slot > 1) return;
    const slots = this.glowing.get(actor) ?? [];
    slots[slot] = { state, at: this.clock };
    this.glowing.set(actor, slots);
  }

  private control(actor: number, category: number, args: number[], argActor: number, vfx?: number): void {
    switch (category) {
      case 0x23: this.tethers.set(actor, { id: args[1] ?? 0, target: argActor || args[2] || 0 }); break;
      case 0x2F: this.tethers.delete(actor); break;
      case 0x3E: this.setGlow(actor, args[0] ?? 0, args[1] ?? 0); break;
      case 0x22: this.mark({ actor, id: args[0] ?? 0, vfx }); break;
      case 0x31: this.partFlags.set(actor, args[0] ?? 0); break;
      case 0x3F: this.modelStates.set(actor, args[0] ?? 0); break;
      case 0x5FB:
        this.modelStates.set(actor, this.stateOf(args[0] ?? 0));
        if (this.warpsOut(args[0] ?? 0)) this.warping.set(actor, { at: this.clock + WARP_DELAY, begun: false });
        break;
      case 0xDF: this.slides.set(actor, this.clock); break;
      case 0xB7: this.ground.push({ id: args[0] ?? 0, x: dequantize(args[1]), y: dequantize(args[2]), z: dequantize(args[3]), key: ++this.groundKey }); break;
      case 0x25F: this.leaving.push(actor); break;
      case 0x19A: this.beats.push({ object: actor, state: args[0] ?? 0, timeline: 0, over: true }); break;
      // UNVERIFIED: what the other values of this one do to an object.
      case 0x6A: if (args[0] === 7) this.beats.push({ object: actor, state: 0, timeline: 0, over: true }); break;
      // A tower fills: the object takes a state without a timeline of its own to lead there.
      case 0x199: this.beats.push({ object: actor, state: args[0] ?? 0, timeline: 0, set: true }); break;
      case 0x19D: this.beats.push({ object: actor, state: args[0] ?? 0, timeline: args[1] ?? 0 }); break;
      case 0x197: this.play(actor, args[0] ?? 0); break;
      case 0x1F6: {
        const sign = args[0] ?? 0;
        if (!argActor || argActor === NO_TARGET) this.signs.delete(sign);
        else { for (const [s, t] of this.signs) if (t === argActor) this.signs.delete(s); this.signs.set(sign, argActor); }
        break;
      }
    }
  }
}

// FluffySim sends a boss that walks or turns a new facing at most every so many seconds (ModelSync.SendInterval),
// and its stand-in for the client takes each at once.
const TURN_SECONDS = 0.2;

// Turns the bosses evenly from one facing they are sent to the next, the short way round. A teleport still
// shows its new facing at once. Changes the snapshot's own actors: telegraphs have a rotation of their own.
class Turns {
  actors: Actor[] = [];
  // Who was put somewhere since the last step.
  readonly placed = new Set<number>();
  // `told` is the sim's facing, `shown` the one last written over it.
  private readonly known = new Map<number, { told: number; shown: number; from: number; by: number; at: number }>();

  clear(): void { this.known.clear(); this.placed.clear(); }

  step(clock: number): void {
    const live = new Set<number>();
    for (const a of this.actors) {
      if (!a.bnpcBase) continue;
      live.add(a.id);
      const t = this.known.get(a.id);
      if (!t || this.placed.has(a.id)) { this.known.set(a.id, { told: a.rot, shown: a.rot, from: a.rot, by: 0, at: clock }); continue; }
      // A snapshot met again holds what was written into it.
      if (a.rot !== t.shown && a.rot !== t.told) { t.told = a.rot; t.from = t.shown; t.by = shortWay(a.rot - t.shown); t.at = clock; }
      a.rot = t.shown = t.from + t.by * Math.min(1, Math.max(0, clock - t.at) / TURN_SECONDS);
    }
    this.placed.clear();
    for (const id of this.known.keys()) if (!live.has(id)) this.known.delete(id);
  }
}

function shortWay(by: number): number { return by - 2 * Math.PI * Math.round(by / (2 * Math.PI)); }

// FluffySim's MathUtil.QuantizePosition, undone.
function dequantize(v: number | undefined): number { return (v ?? 0) / (100 * 0.32767) - 1000; }
