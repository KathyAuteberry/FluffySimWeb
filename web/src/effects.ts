import * as THREE from 'three';
import type { PacketClient } from './client';
import type { Actor, Snapshot, Waymark } from './types';
import { VfxSystem, type Effect } from './vfx';

const WAYMARK_FILES: Record<string, string> = { A: 'a', B: 'b', C: 'c', D: 'd', One: '1', Two: '2', Three: '3', Four: '4' };
// The game's waymarks (a glow on the ground, the letter high above it); `?waymarkicons` keeps the
// flat icons instead.
const WAYMARK_EFFECTS = !new URLSearchParams(location.search).has('waymarkicons');
// The game's omens; `?omenshapes` draws the page's own flat shapes instead.
const OMEN_EFFECTS = !new URLSearchParams(location.search).has('omenshapes');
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

  constructor(private readonly bodyHeight: (id: number) => number) {}

  has(key: string): boolean { return !!this.live.get(key)?.effect; }

  update(snap: Snapshot, client: PacketClient | undefined, dt: number, camera: THREE.Camera, waymarks: Waymark[]): void {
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
    this.frame++;
    this.vfx.update(dt, camera);
  }

  // A cast's telegraph, scaled as the client scales it: rectangles by half width × length,
  // everything else by radius. A cross is the same bar twice, the second turned 90°.
  // Call before update in the frame it shows; returns whether the game's effect is playing.
  castOmen(key: string, omen: string, castType: number, range: number, width: number, casterRadius: number,
    x: number, y: number, z: number, rot: number): boolean {
    if (!OMEN_EFFECTS) return false;
    const path = omenPath(omen);
    const r = Math.max(1, range + (HITBOX_TYPES.includes(castType) ? casterRadius : 0));
    const rect = RECT_TYPES.includes(castType);
    const scale = new THREE.Vector3(rect ? (width > 0 ? width / 2 : r) : r, 1, r);
    this.keep(`omen:${key}`, path, fixed(x, y, z, rot, scale));
    if (castType === CROSS) this.keep(`omen:${key}:cross`, path, fixed(x, y, z, rot + Math.PI / 2, scale));
    return this.has(`omen:${key}`);
  }

  staticEffect(key: string, path: string, x: number, y: number, z: number, rot: number, sx: number, sy: number, sz: number): boolean {
    if (!OMEN_EFFECTS && path.startsWith('vfx/omen/')) return false;
    this.keep(`static:${key}`, path, fixed(x, y, z, rot, new THREE.Vector3(sx, sy, sz)));
    return this.has(`static:${key}`);
  }

  // A layout effect, played for as long as its piece of the arena shows.
  scenery(key: string, path: string, position: number[], rotation: number[], scale: number[]): void {
    const [x, y, z] = position;
    this.keep(`scenery:${key}`, path, {
      position: (out: THREE.Vector3) => out.set(x, y, z), rotation: () => 0,
      orientation: new THREE.Quaternion(rotation[0], rotation[1], rotation[2], rotation[3]),
      scale: new THREE.Vector3(scale[0], scale[1], scale[2]),
    });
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
      bodyHeight: (onTarget: boolean) => this.bodyHeight(onTarget && target !== undefined ? target : id),
    };
  }
}

function fixed(x: number, y: number, z: number, rot: number, scale?: THREE.Vector3) {
  return { position: (out: THREE.Vector3) => out.set(x, y, z), rotation: () => rot, scale };
}

// FluffySim's CastType: Cone2, Rectangle2 and Circle2 reach past the caster's hitbox.
const HITBOX_TYPES = [3, 4, 5];
const RECT_TYPES = [4, 8, 11, 12];
const CROSS = 11;

function omenPath(raw: string): string {
  const withExt = raw.endsWith('.avfx') ? raw : `${raw}.avfx`;
  return withExt.includes('/') ? withExt : `vfx/omen/eff/${withExt}`;
}

// UNVERIFIED: head markers sit over the head bone, which the page doesn't have.
function headHeight(a: Actor): number { return a.role ? 2.0 : Math.max(2.5, a.radius * 1.2); }

export function tethers(snap: Snapshot, client?: PacketClient): { id: number; a: number; b: number }[] {
  const all = [...(snap.tethers ?? [])];
  for (const [actor, t] of client?.tethers ?? [])
    if (!all.some((x) => (x.a === actor && x.b === t.target) || (x.b === actor && x.a === t.target))) all.push({ id: t.id, a: actor, b: t.target });
  return all;
}
