import type { Packet } from './types';

export interface NativeTether { id: number; target: number; }
export interface Lockon { id: number; until: number; }
export interface Talk { text: string; until: number; }

// Client-side state built from FluffySim's multiplayer packets: what the fakes keep no record of.
// The same packets reach an in-game peer, so this grows into the web peer's whole world model.
export class PacketClient {
  readonly tethers = new Map<number, NativeTether>();
  readonly lockons = new Map<number, Lockon>();
  talk: Talk | null = null;
  clock = 0;

  reset(): void { this.tethers.clear(); this.lockons.clear(); this.talk = null; }

  apply(packets: Packet[], clock: number): void {
    this.clock = clock;
    for (const p of packets) {
      switch (p.k) {
        case 'control': this.control(p.Actor as number, p.Category as number, p.Args as number[], p.ArgActor as number); break;
        case 'controlTarget': this.control(p.Actor as number, p.Category as number, p.Args as number[], p.Target as number); break;
        case 'despawn': this.tethers.delete(p.Actor as number); this.lockons.delete(p.Actor as number); break;
        case 'battleTalk': this.talk = { text: `Battle talk #${p.TextId}`, until: clock + (p.DurationMs as number) / 1000 }; break;
        case 'npcYell': this.talk = { text: `Yell #${p.YellId}`, until: clock + 4 }; break;
      }
    }
    for (const [actor, l] of this.lockons) if (l.until < clock) this.lockons.delete(actor);
    if (this.talk && this.talk.until < clock) this.talk = null;
  }

  private control(actor: number, category: number, args: number[], argActor: number): void {
    switch (category) {
      case 0x23: this.tethers.set(actor, { id: args[1] ?? 0, target: argActor || args[2] || 0 }); break;
      case 0x2F: this.tethers.delete(actor); break;
      case 0x22: this.lockons.set(actor, { id: args[0] ?? 0, until: this.clock + 6 }); break;
    }
  }
}
