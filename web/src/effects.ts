import * as THREE from 'three';
import type { PacketClient } from './client';
import type { Actor, Snapshot, Waymark } from './types';
import { VfxSystem, type Effect } from './vfx';

const WAYMARK_FILES: Record<string, string> = { A: 'a', B: 'b', C: 'c', D: 'd', One: '1', Two: '2', Three: '3', Four: '4' };
const WAYMARK_EFFECTS = new URLSearchParams(location.search).has('waymarkfx');
const GROUND_SECONDS = 8; // UNVERIFIED: how long a placed ground effect plays before it is let go.

interface Live { effect: Effect | null; pending: boolean; seen: number }

// Keeps the game's own effects in step with what the sim shows: tethers, effects attached to
// characters (head markers, status loops, scenario effects), ground effects and waymarks. Anything
// whose effect file wasn't extracted keeps the page's stand-in drawing (`has` says which).
export class SceneEffects {
  readonly vfx = new VfxSystem();
  private readonly live = new Map<string, Live>();
  private readonly actors = new Map<number, Actor>();
  private frame = 0;

  has(key: string): boolean { return !!this.live.get(key)?.effect; }

  update(snap: Snapshot, client: PacketClient | undefined, dt: number, camera: THREE.Camera, waymarks: Waymark[]): void {
    this.frame++;
    this.actors.clear();
    for (const a of snap.actors ?? []) this.actors.set(a.id, a);

    for (const t of tethers(snap, client)) {
      const path = this.vfx.tetherPath(t.id);
      if (path) this.keep(`tether:${t.id}:${t.a}:${t.b}`, path, this.actorAnchor(t.a, 0, t.b));
    }
    for (const a of snap.actors ?? []) {
      if (a.hidden) continue;
      for (const path of a.avfx ?? []) this.keep(`avfx:${a.id}:${path}`, path, this.actorAnchor(a.id, 0));
      for (const s of a.statuses) for (const path of this.vfx.statusLoopPaths(s.id)) this.keep(`status:${a.id}:${s.id}:${path}`, path, this.actorAnchor(a.id, 0));
      const lockon = client?.lockons.get(a.id);
      const lockonPath = lockon ? this.vfx.lockonPath(lockon.id) : null;
      if (lockonPath) this.keep(`lockon:${a.id}:${lockon!.id}`, lockonPath, this.actorAnchor(a.id, headHeight(a)));
    }
    // The game's waymark effects don't render right yet (the letter floats metres up); the icons stay.
    if (WAYMARK_EFFECTS) for (const m of waymarks) {
      const file = WAYMARK_FILES[m.slot];
      if (file) this.keep(`waymark:${m.slot}:${m.x}:${m.z}`, `vfx/common/eff/fld_mark_${file}0f.avfx`, fixed(m.x, m.y, m.z, 0));
    }
    while (client?.ground.length) {
      const g = client.ground.shift()!;
      const path = this.vfx.groundPath(g.id);
      if (!path) continue;
      void this.vfx.spawn(path, fixed(g.x, g.y, g.z, 0)).then((e) => { if (e) setTimeout(() => this.vfx.remove(e), GROUND_SECONDS * 1000); });
    }
    for (const [key, l] of this.live) {
      if (l.seen === this.frame) continue;
      if (l.effect) this.vfx.remove(l.effect);
      l.pending = false;
      this.live.delete(key);
    }
    this.vfx.update(dt, camera);
  }

  clear(): void {
    for (const l of this.live.values()) if (l.effect) this.vfx.remove(l.effect);
    this.live.clear();
  }

  private keep(key: string, path: string, anchor: Parameters<VfxSystem['spawn']>[1]): void {
    const l = this.live.get(key);
    if (l) { l.seen = this.frame; return; }
    const entry: Live = { effect: null, pending: true, seen: this.frame };
    this.live.set(key, entry);
    void this.vfx.spawn(path, anchor).then((e) => {
      if (!e) return;
      if (!entry.pending) this.vfx.remove(e); else entry.effect = e;
    });
  }

  private actorAnchor(id: number, height: number, target?: number) {
    return {
      position: (out: THREE.Vector3) => { const a = this.actors.get(id); return a ? out.set(a.x, a.y + height, a.z) : out; },
      rotation: () => this.actors.get(id)?.rot ?? 0,
      target: target === undefined ? undefined : (out: THREE.Vector3) => { const b = this.actors.get(target); return b ? out.set(b.x, b.y, b.z) : null; },
    };
  }
}

function fixed(x: number, y: number, z: number, rot: number) {
  return { position: (out: THREE.Vector3) => out.set(x, y, z), rotation: () => rot };
}

// UNVERIFIED: head markers sit over the head bone, which the page doesn't have.
function headHeight(a: Actor): number { return a.role ? 2.0 : Math.max(2.5, a.radius * 1.2); }

export function tethers(snap: Snapshot, client?: PacketClient): { id: number; a: number; b: number }[] {
  const all = [...(snap.tethers ?? [])];
  for (const [actor, t] of client?.tethers ?? [])
    if (!all.some((x) => (x.a === actor && x.b === t.target) || (x.b === actor && x.a === t.target))) all.push({ id: t.id, a: actor, b: t.target });
  return all;
}
