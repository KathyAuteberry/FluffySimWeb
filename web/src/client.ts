import type { Actor, Packet } from './types';
import { ROLES } from './roles';

const NO_TARGET = 0xE0000000;

export interface NativeTether { id: number; target: number; }
export interface Lockon { id: number; until: number; }
export interface Talk { text: string; until: number; }
export interface Fired { actor: number; action: number; x: number; y: number; z: number; rot: number; target: number | null; targets: number[] }
export interface GroundVfx { id: number; x: number; y: number; z: number; key: number; }

// Client-side state built from FluffySim's multiplayer packets: what the fakes keep no record of.
// The same packets reach an in-game peer, so this grows into the web peer's whole world model.
export class PacketClient {
  readonly tethers = new Map<number, NativeTether>();
  readonly lockons = new Map<number, Lockon>();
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
  readonly mapPlays: { slot: number; timeline: number }[] = [];
  // Actions each actor resolved since the scene last looked, for their release animations.
  private readonly actions = new Map<number, number[]>();
  // Every action resolved since the scene last looked, for their timelines' effects.
  readonly fired: Fired[] = [];

  // Animations a scenario played on an actor by number, for their effects and fades.
  readonly played: { actor: number; timeline: number }[] = [];

  takeActions(actor: number): number[] {
    const list = this.actions.get(actor);
    if (!list) return [];
    this.actions.delete(actor);
    return list;
  }
  clock = 0;

  reset(): void { this.tethers.clear(); this.slides.clear(); this.lockons.clear(); this.signs.clear(); this.mapEffects.clear(); this.mapPlays.length = 0; this.turning.clear(); this.actions.clear(); this.fired.length = 0; this.played.length = 0; this.ground.length = 0; this.mapVersion++; this.talk = null; this.weather = { id: 0, since: 0 }; }

  // FluffySim's PacketActor: 1-8 are party seats in PartyRole order, 9 the receiving player,
  // anything above a spawned object's own id.
  private readonly seatIds = new Map<number, number>();

  setParty(actors: Actor[]): void {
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
        case 'control': this.control(this.id(p.Actor as number), p.Category as number, p.Args as number[], this.id(p.ArgActor as number)); break;
        case 'controlTarget': this.control(this.id(p.Actor as number), p.Category as number, p.Args as number[], this.id(p.Target as number)); break;
        case 'despawn': this.tethers.delete(this.id(p.Actor as number)); this.lockons.delete(this.id(p.Actor as number)); break;
        case 'effect': {
          const actor = this.id(p.Actor as number);
          const list = this.actions.get(actor) ?? [];
          list.push(p.ActionId as number);
          this.actions.set(actor, list.slice(-4));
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
          (p.States as number[]).forEach((state, slot) => this.mapEffects.set(slot, state));
          this.mapVersion++;
          break;
        case 'mapEffect':
          this.mapPlays.push({ slot: p.Index as number, timeline: (p.PacketFlags as number) >>> 16 });
          this.turning.set(p.Index as number, { state: (p.PacketFlags as number) & 0xFFFF, at: clock + this.fadeSeconds(p.Index as number, (p.PacketFlags as number) >>> 16) / 2 });
          this.turn(clock);
          break;
        case 'weather': if (this.weather.id !== p.WeatherId) this.weather = { id: p.WeatherId as number, since: clock }; break;
        case 'battleTalk': this.talk = { text: `Battle talk #${p.TextId}`, until: clock + (p.DurationMs as number) / 1000 }; break;
        case 'npcYell': this.talk = { text: `Yell #${p.YellId}`, until: clock + 4 }; break;
      }
    }
    for (const [actor, l] of this.lockons) if (l.until < clock) this.lockons.delete(actor);
    if (this.talk && this.talk.until < clock) this.talk = null;
  }

  // Gives each piece of the arena its new state once its time has come.
  turn(clock: number): void {
    for (const [slot, t] of this.turning) {
      if (t.at > clock) continue;
      this.turning.delete(slot);
      this.mapEffects.set(slot, t.state);
      this.mapVersion++;
    }
  }

  private control(actor: number, category: number, args: number[], argActor: number): void {
    switch (category) {
      case 0x23: this.tethers.set(actor, { id: args[1] ?? 0, target: argActor || args[2] || 0 }); break;
      case 0x2F: this.tethers.delete(actor); break;
      case 0x22: this.lockons.set(actor, { id: args[0] ?? 0, until: this.clock + 6 }); break;
      case 0xDF: this.slides.set(actor, this.clock); break;
      case 0xB7: this.ground.push({ id: args[0] ?? 0, x: dequantize(args[1]), y: dequantize(args[2]), z: dequantize(args[3]), key: ++this.groundKey }); break;
      case 0x197: this.played.push({ actor, timeline: args[0] ?? 0 }); break;
      case 0x1F6: {
        const sign = args[0] ?? 0;
        if (!argActor || argActor === NO_TARGET) this.signs.delete(sign);
        else { for (const [s, t] of this.signs) if (t === argActor) this.signs.delete(s); this.signs.set(sign, argActor); }
        break;
      }
    }
  }
}

// FluffySim's MathUtil.QuantizePosition, undone.
function dequantize(v: number | undefined): number { return (v ?? 0) / (100 * 0.32767) - 1000; }
