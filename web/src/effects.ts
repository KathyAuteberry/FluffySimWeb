import * as THREE from 'three';
import type { PacketClient } from './client';
import type { Actor, Snapshot, Waymark } from './types';
import { VfxSystem, type Anchor, type Effect, type Fade, type Part } from './vfx';
import type { AnimFx } from './models';
import { EventModels, type EventModel } from './eobjects';
import { AIM } from './warm';
import { BEGIN, EffectGroups, played, type GroupPlays, type PlacedEffect } from './groups';

const WAYMARK_FILES: Record<string, string> = { A: 'a', B: 'b', C: 'c', D: 'd', One: '1', Two: '2', Three: '3', Four: '4' };
// The game's waymarks (a glow on the ground, the letter high above it); `?waymarkicons` keeps the
// flat icons instead.
const WAYMARK_EFFECTS = !new URLSearchParams(location.search).has('waymarkicons');
// The game's omens; `?omenshapes` draws the page's own flat shapes instead.
const OMEN_EFFECTS = !new URLSearchParams(location.search).has('omenshapes');
const LEAVING_FRAMES = 21; // UNVERIFIED: read off one recording of the black holes in Dancing Mad.
const GROUND_SECONDS = 8; // UNVERIFIED: how long a placed ground effect plays before it is let go.

interface Live { path: string; effect: Effect | null; pending: boolean; seen: number; failed?: boolean }
interface EventObjectEffects extends EventModel { effects: PlacedEffect[]; plays: GroupPlays }

// Keeps the game's own effects in step with what the sim shows: tethers, effects attached to
// characters (head markers, status loops, scenario effects), ground effects and waymarks. Anything
// whose effect file wasn't extracted keeps the page's stand-in drawing (`has` says which).
export class SceneEffects {
  readonly vfx = new VfxSystem();
  private readonly live = new Map<string, Live>();
  private readonly actors = new Map<number, Actor>();
  private frame = 0;
  private clock = 0;
  private runTime = 0;
  // Actor → the action whose cast effects already started, and when.
  private readonly casting = new Map<number, { action: number; at: number }>();
  // Timeline effects waiting for their frame.
  private readonly queued: { at: number; path: string; anchor: Anchor; hold: number }[] = [];
  // Actor → the fades of the last timeline a scenario played on it, and when that began.
  private readonly fading = new Map<number, { fades: Fade[]; at: number; until?: number }>();
  private readonly parting = new Map<number, { parts: Part[]; at: number }>();
  // Timeline sounds waiting for their frame, and what plays them.
  private readonly ringing: { at: number; path: string; from: THREE.Vector3 }[] = [];
  heard: ((path: string, from: THREE.Vector3) => void) | null = null;
  private readonly lastSeen = new Map<number, THREE.Vector3>();
  // EObj row → the effects its shared group places, relative to the object, and what its states tell them.
  private eobjEffects = new Map<number, EventObjectEffects>();
  readonly groups = new EffectGroups(this.vfx);
  private objects = new Set<number>();
  readonly models = new EventModels();
  // StatusLoopVFX row → its effects.
  private loops: Record<string, string[]> = {};

  constructor(private readonly bodyHeight: (id: number) => number, private readonly skeleton: (id: number) => string | null,
    private readonly castFx: (id: number, action: number) => AnimFx[], private readonly modelScale: (id: number) => number,
    private readonly bindPoint: (id: number, point: number, out: THREE.Vector3) => boolean, private readonly modelVfx: (id: number, state?: number) => string | null) {
    void fetch(`${import.meta.env.BASE_URL}assets/vfx/loops.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : {}))
      .then((j: Record<string, string[]>) => { this.loops = j; })
      .catch(() => {});
    void fetch(`${import.meta.env.BASE_URL}assets/eobj.json`)
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : {}))
      .then((j: Record<string, EventObjectEffects>) => { this.eobjEffects = new Map(Object.entries(j).map(([k, v]) => [Number(k), v])); })
      .catch(() => {});
  }

  // The parts of an actor's model its timelines show now.
  parts(id: number): number[] {
    const p = this.parting.get(id);
    if (!p) return [];
    const frame = (this.clock - p.at) * 30;
    return p.parts.filter((k) => k.shown && frame >= k.time && frame < k.time + k.frames).map((k) => k.number);
  }

  private switchParts(id: number, key: string | undefined): void {
    const parts = this.vfx.parts(key, this.skeleton(id));
    if (parts.length) this.parting.set(id, { parts, at: this.clock });
  }

  // How much of an actor its last played timeline leaves showing. What the last fade ends on
  // stays: a boss that hid is gone until a timeline shows it again. UNVERIFIED: one without
  // fades (the warp a boss returns with) shows its actor.
  visibility(id: number): number {
    const f = this.fading.get(id);
    if (!f || this.clock > (f.until ?? Infinity)) return 1;
    const frame = (this.clock - f.at) * 30;
    let shown = f.fades.length ? f.fades[0].from : 1;
    for (const k of f.fades) if (frame >= k.time) shown = k.from + (k.to - k.from) * Math.min(1, (frame - k.time) / Math.max(1, k.frames));
    return shown;
  }

  // Whether an actor is hidden still. One spawned unseen appears by the timeline that fades it in, which the
  // sim's stand-in for the client doesn't know of an action's. One hidden after it was seen, its scenario hides.
  private readonly over = new Set<number>(); // Event objects told to end what they show.
  private readonly seen = new Set<number>();
  private readonly revealed = new Set<number>();
  hides(a: { id: number; hidden: boolean }): boolean {
    if (!a.hidden) this.seen.add(a.id);
    return a.hidden && (this.seen.has(a.id) || !this.revealed.has(a.id));
  }

  private fade(id: number, fades: Fade[], until?: number): void {
    this.fading.set(id, { fades, at: this.clock, until });
    if (fades.some((k) => k.from < k.to)) this.revealed.add(id);
  }

  statusLoops(row: number): string[] { return this.loops[row] ?? []; }

  // Also while it loads: a stand-in must not flash for the first frame.
  has(key: string): boolean { const l = this.live.get(key); return !!l && !l.failed; }

  // Where an action on the ground would go now.
  aim: { x: number; y: number; z: number; radius: number } | null = null;
  // Where it was last, for the ring to fade out at.
  private readonly aimed = new THREE.Vector3();
  private readonly aimSize = new THREE.Vector3(1, 1, 1);

  update(snap: Snapshot, client: PacketClient | undefined, dt: number, camera: THREE.Camera, waymarks: Waymark[]): void {
    // A run starting over shows everyone again.
    if ((snap.t ?? 0) < this.runTime) { this.groups.clear('eobj:'); this.models.clear(); this.objects.clear(); this.fading.clear(); this.parting.clear(); this.seen.clear(); this.revealed.clear(); this.queued.length = this.ringing.length = 0; this.dropLive(); }
    this.runTime = snap.t ?? 0;
    this.actors.clear();
    for (const a of snap.actors ?? []) this.actors.set(a.id, a);

    for (const id of client?.leaving.splice(0) ?? []) this.fading.set(id, { fades: [{ time: 0, frames: LEAVING_FRAMES, from: 1, to: 0 }], at: this.clock });
    for (const id of this.fading.keys()) if (!this.actors.has(id) && !snap.eobjs?.some((o) => o.id === id)) this.fading.delete(id);
    for (const ids of [this.seen, this.revealed]) for (const id of ids) if (!this.actors.has(id)) ids.delete(id);

    for (const t of tethers(snap, client)) {
      const path = this.vfx.tetherPath(t.id);
      if (path) this.keep(`tether:${t.id}:${t.a}:${t.b}`, path, this.actorAnchor(t.a, t.b));
    }
    for (const a of snap.actors ?? []) {
      if (this.hides(a)) continue;
      const worn = this.visibility(a.id) > 0.5 ? this.modelVfx(a.id, client?.modelStates.get(a.id)) : null;
      if (worn) this.keep(`model:${a.id}`, worn, this.actorAnchor(a.id));
      for (const s of a.statuses) for (const path of s.loop ? this.statusLoops(s.loop) : this.vfx.statusLoopPaths(s.id)) this.keep(`status:${a.id}:${s.id}:${path}`, path, this.actorAnchor(a.id));
    }
    for (const [key, l] of client?.lockons ?? []) {
      const a = this.actors.get(l.actor), path = l.path ?? this.vfx.lockonPath(l.id!), marked = this.live.get(key)?.effect;
      if (!a || !path || (!l.vfx && this.hides(a))) continue;
      if (marked && (marked.idle || (marked.endless && !l.vfx && snap.clock > l.after))) client!.lockons.delete(key);
      else this.keep(key, path, this.actorAnchor(a.id));
    }
    this.eventObjects(snap, client);
    this.groups.update(dt);
    this.models.update(dt);
    this.clock += dt;
    this.actionEffects(snap, client);
    if (WAYMARK_EFFECTS) for (const m of waymarks) {
      const file = WAYMARK_FILES[m.slot];
      if (file) this.keep(`waymark:${m.slot}:${m.x}:${m.z}`, `vfx/common/eff/fld_mark_${file}0f.avfx`, fixed(m.x, m.y, m.z, 0));
    }
    const aim = this.aim;
    if (aim) this.keep('aim', AIM, { position: (out) => { if (this.aim) this.aimed.copy(this.aim); return out.copy(this.aimed); }, rotation: () => 0, scale: this.aimSize.set(aim.radius, 1, aim.radius) });
    while (client?.ground.length) {
      const g = client.ground.shift()!;
      const path = this.vfx.groundPath(g.id);
      if (!path) continue;
      void this.vfx.spawn(path, fixed(g.x, g.y, g.z, 0)).then((e) => { if (e) setTimeout(() => this.vfx.remove(e), GROUND_SECONDS * 1000); });
    }
    for (const [key, l] of this.live) {
      if (l.seen === this.frame) continue;
      if (l.effect) { if (key.startsWith('model:') || key === 'aim') this.vfx.leave(l.effect); else this.vfx.remove(l.effect); }
      l.pending = false;
      this.live.delete(key);
    }
    this.frame++;
    this.vfx.update(dt, camera);
  }

  // An event object plays the timeline of the state it is spawned in, then one for each beat. An effect that no
  // timeline of its group mentions shows for as long as the object does; one that a timeline starts waits for it.
  private eventObjects(snap: Snapshot, client: PacketClient | undefined): void {
    const seen = new Set<number>(), beats = client?.beats.splice(0) ?? [];
    for (const o of snap.eobjs ?? []) {
      const known = this.eobjEffects.get(o.eobj);
      if (o.hidden || !known || this.visibility(o.id) <= 0.5) continue;
      seen.add(o.id);
      const key = `eobj:${o.id}`;
      const root = new THREE.Vector3(o.x, o.y, o.z);
      const place = (e: PlacedEffect): Anchor => {
        const turn = new THREE.Quaternion().setFromAxisAngle(UP, o.rot), at = new THREE.Vector3(...e.position as [number, number, number]).applyQuaternion(turn);
        const p = placed([at.x + o.x, at.y + o.y, at.z + o.z], e.rotation, e.scale);
        // The torch in a statue's hand goes where the statue does.
        const position = !known.pieces?.[e.sub >>> 24] ? p.position : (out: THREE.Vector3) => {
          const by = this.models.carried(o.id, e.sub);
          return by ? out.set(e.position[0], e.position[1], e.position[2]).applyMatrix4(by).applyQuaternion(turn).add(root) : p.position(out);
        };
        return { ...p, position, orientation: turn.clone().multiply(p.orientation!) };
      };
      const play = (bits: string[], afresh = false): void => { this.models.play(o, known, bits); this.groups.play(key, known.plays, bits, (sub) => { const e = known.effects.find((x) => x.sub === sub); return e ? { path: e.path, anchor: place(e) } : null; }, false, afresh); };
      const first = o.state ? played(known.plays, o.state, o.state) : known.plays['0'] ? ['0'] : [];
      const said = first.length || o.state, steered = new Set(Object.values(known.plays).flatMap((p) => p.Do.filter((s) => said || s[2] === BEGIN).map((s) => s[0])));
      if (!this.objects.has(o.id)) { this.objects.add(o.id); play(first); }
      for (const beat of beats) if (beat.object === o.id) {
        if (!beat.over) { this.over.delete(o.id); play(played(known.plays, beat.timeline, beat.state), beat.set); continue; }
        // UNVERIFIED: that this ends everything the object shows, whatever its number.
        this.over.add(o.id); this.groups.end(key); this.models.end(o.id);
      }
      if (this.over.has(o.id)) continue;
      known.effects.forEach((e, i) => { if (!steered.has(e.sub) && this.models.carried(o.id, e.sub) !== null) this.keep(`${key}:${i}`, e.path, place(e)); });
    }
    for (const id of this.objects) if (!seen.has(id)) { this.objects.delete(id); this.over.delete(id); this.groups.end(`eobj:${id}`); this.models.end(id); }
  }

  // What the game's action timelines start: the cast effect for as long as the cast bar runs,
  // the cast timeline once when it begins, and when the action resolves the release timeline on
  // the caster (its goal the target or the target spot) and the hit timeline on every target.
  private actionEffects(snap: Snapshot, client: PacketClient | undefined): void {
    for (const a of snap.actors ?? []) {
      this.lastSeen.set(a.id, (this.lastSeen.get(a.id) ?? new THREE.Vector3()).set(a.x, a.y, a.z));
      const cast = a.cast;
      if (!cast) { this.casting.delete(a.id); continue; }
      const fx = this.vfx.action(cast.action);
      if (fx?.castVfx) this.keep(`cast:${a.id}:${cast.action}`, fx.castVfx, this.actorAnchor(a.id));
      // UNVERIFIED: the cast loop's animation effects are held for the whole cast, not their
      // timeline's own duration (Crystallize Time's glow lasts the cast bar in game). They wait for the motion
      // before the loop: the Usurper's kick begins to glow 0.9 s into its cast.
      const since = this.casting.get(a.id)?.action === cast.action ? this.clock - this.casting.get(a.id)!.at : 0;
      this.castFx(a.id, cast.action).forEach((e, i) => {
        if (since >= e.Time / 30 && since < (e.End ?? Infinity) / 30) this.keep(`castanim:${a.id}:${cast.action}:${i}`, e.Path, this.actorAnchor(a.id));
      });
      if (this.casting.get(a.id)?.action === cast.action) continue;
      this.casting.set(a.id, { action: cast.action, at: this.clock });
      if (fx) this.switchParts(a.id, fx.cast);
      if (fx) this.queueTimeline(fx.cast, a.id, this.follow(a.id), cast.target && cast.target !== a.id ? this.follow(cast.target) : undefined);
    }
    while (client?.fired.length) {
      const f = client.fired.shift()!;
      const fx = this.vfx.action(f.action);
      if (!fx) continue;
      // An action can hide its actor too. UNVERIFIED: only one kept under "hide" leaves it hidden, until the
      // next thing it does.
      this.switchParts(f.actor, fx.release);
      const fades = fx.release ? this.vfx.fades(fx.release, this.skeleton(f.actor)) : [];
      // One kept under "show" brings out an actor spawned unseen or warped out, fading it in or not.
      const shows = !!fx.release?.includes('/show/');
      if (shows) { this.revealed.add(f.actor); this.seen.delete(f.actor); }
      const last = fades.at(-1);
      if (last) this.fade(f.actor, fades, fx.release!.includes('/hide/') ? Infinity : this.clock + (last.time + last.frames) / 30);
      else if (shows || this.fading.get(f.actor)?.until) this.fading.delete(f.actor);
      const spot = f.x || f.y || f.z ? new THREE.Vector3(f.x, f.y, f.z) : null;
      // A release's goal stays where its target stood when the action landed: the donut that
      // follows a dragon head's pop binds to the player who hugged it, and in game it stays put
      // while that player walks off. UNVERIFIED: only a binder without an end (Life -1) goes along, like a
      // stack marker; the others are bound for some frames, 0 in the donut's case, and that is not read.
      const goal = f.target ? this.rooted(f.target) : spot ? (out: THREE.Vector3) => out.copy(spot) : undefined;
      this.queueTimeline(fx.release, f.actor, this.follow(f.actor), goal, f.target ?? f.actor, f.target ? this.follow(f.target) : undefined);
      for (const t of f.targets) this.queueTimeline(fx.hit, t, this.follow(t), this.follow(f.actor), f.actor);
    }
    while (client?.played.length) {
      const p = client.played.shift()!, key = this.vfx.playedKey(p.timeline);
      if (!key) continue;
      this.queueTimeline(key, p.actor, this.follow(p.actor));
      this.switchParts(p.actor, key);
      this.fade(p.actor, this.vfx.fades(key, this.skeleton(p.actor)));
    }
    for (let i = this.ringing.length - 1; i >= 0; i--) {
      if (this.ringing[i].at > this.clock) continue;
      const [r] = this.ringing.splice(i, 1);
      this.heard?.(r.path, r.from);
    }
    for (let i = this.queued.length - 1; i >= 0; i--) {
      const q = this.queued[i];
      if (q.at > this.clock) continue;
      this.queued.splice(i, 1);
      void this.vfx.oneShot(q.path, q.anchor, q.hold);
    }
  }

  private queueTimeline(key: string | undefined, owner: number, position: (out: THREE.Vector3) => THREE.Vector3 | null,
    target?: (out: THREE.Vector3) => THREE.Vector3 | null, targetId?: number, targetNow?: (out: THREE.Vector3) => THREE.Vector3 | null): void {
    if (this.heard) for (const e of this.vfx.timelineSounds(key, this.skeleton(owner))) this.ringing.push({ at: this.clock + e.time / 30, path: e.path, from: position(new THREE.Vector3()) ?? new THREE.Vector3() });
    for (const e of this.vfx.timeline(key, this.skeleton(owner))) {
      if (!e.path.endsWith('.avfx')) continue;
      const scale = e.scale.some((v) => v !== 1) ? new THREE.Vector3(e.scale[0], e.scale[1], e.scale[2]) : undefined;
      const anchor: Anchor = {
        position: (out) => position(out) ?? out,
        rotation: () => this.actors.get(owner)?.rot ?? 0,
        gone: () => !this.actors.has(owner),
        scale,
        target: target ? (out) => target(out) : undefined,
        targetNow,
        bodyHeight: (onTarget) => this.bodyHeight(onTarget && targetId !== undefined ? targetId : owner),
        bodyScale: (onTarget) => this.modelScale(onTarget && targetId !== undefined ? targetId : owner),
        bindPoint: (point, onTarget, out) => this.bindPoint(onTarget && targetId !== undefined ? targetId : owner, point, out),
      };
      this.queued.push({ at: this.clock + e.time / 30, path: e.path, anchor, hold: Math.max(e.duration, 1) / 30 });
    }
  }

  // Where an actor stands now, held there.
  private rooted(id: number) {
    const at = this.follow(id)(new THREE.Vector3());
    return (out: THREE.Vector3): THREE.Vector3 | null => (at ? out.copy(at) : null);
  }

  // Where an actor stands, or last stood once it is gone.
  private follow(id: number) {
    return (out: THREE.Vector3): THREE.Vector3 | null => {
      const a = this.actors.get(id);
      if (a) return out.set(a.x, a.y, a.z);
      const last = this.lastSeen.get(id);
      return last ? out.copy(last) : null;
    };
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
    this.keep(`scenery:${key}`, path, placed(position, rotation, scale));
  }

  // Plays a change of one of the arena's shared groups.
  arenaGroup(group: string, plays: GroupPlays, bits: string[], effect: (sub: number) => { path: string; position: number[]; rotation: number[]; scale: number[] } | undefined, settled: boolean): void {
    this.groups.play(group, plays, bits, (sub) => { const e = effect(sub); return e ? { path: e.path, anchor: placed(e.position, e.rotation, e.scale) } : null; }, settled);
  }

  clear(): void {
    this.groups.clear();
    this.models.clear();
    this.objects.clear();
    this.queued.length = 0;
    this.casting.clear();
    this.fading.clear(); this.seen.clear();
    this.dropLive(true);
  }

  // The next run gives the same numbers to other actors and objects: what it keeps by number would be the last one's.
  private dropLive(all = false): void {
    for (const [key, l] of this.live) {
      if (!all && (key.startsWith('waymark:') || key === 'aim')) continue;
      if (l.effect) this.vfx.remove(l.effect);
      l.pending = false;
      this.live.delete(key);
    }
  }

  private keep(key: string, path: string, anchor: Parameters<VfxSystem['spawn']>[1]): void {
    const l = this.live.get(key);
    if (l) { l.seen = this.frame; return; }
    const entry: Live = { path, effect: null, pending: true, seen: this.frame };
    this.live.set(key, entry);
    void this.vfx.spawn(path, anchor).then((e) => {
      if (!e) { entry.failed = true; return; }
      if (!entry.pending) this.vfx.remove(e); else entry.effect = e;
    });
  }

  private actorAnchor(id: number, target?: number) {
    return {
      position: (out: THREE.Vector3) => this.follow(id)(out) ?? out,
      rotation: () => this.actors.get(id)?.rot ?? 0,
      gone: () => !this.actors.has(id),
      target: target === undefined ? undefined : (out: THREE.Vector3) => { const b = this.actors.get(target); return b ? out.set(b.x, b.y, b.z) : null; },
      bodyHeight: (onTarget: boolean) => this.bodyHeight(onTarget && target !== undefined ? target : id),
      bodyScale: (onTarget: boolean) => this.modelScale(onTarget && target !== undefined ? target : id),
      bindPoint: (point: number, onTarget: boolean, out: THREE.Vector3) => this.bindPoint(onTarget && target !== undefined ? target : id, point, out),
    };
  }
}

const UP = new THREE.Vector3(0, 1, 0);

function placed([x, y, z]: number[], rotation: number[], scale: number[]): Anchor {
  return {
    position: (out: THREE.Vector3) => out.set(x, y, z), rotation: () => 0,
    orientation: new THREE.Quaternion(rotation[0], rotation[1], rotation[2], rotation[3]),
    scale: new THREE.Vector3(scale[0], scale[1], scale[2]),
  };
}

function fixed(x: number, y: number, z: number, rot: number, scale?: THREE.Vector3) {
  return { position: (out: THREE.Vector3) => out.set(x, y, z), rotation: () => rot, scale };
}

// FluffySim's CastType: Cone2, Rectangle2 and Circle2 reach past the caster's hitbox.
const HITBOX_TYPES = [3, 4, 5];
const RECT_TYPES = [4, 8, 11, 12];
const CROSS = 11;

export function omenPath(raw: string): string {
  const withExt = raw.endsWith('.avfx') ? raw : `${raw}.avfx`;
  return withExt.includes('/') ? withExt : `vfx/omen/eff/${withExt}`;
}

export function tethers(snap: Snapshot, client?: PacketClient): { id: number; a: number; b: number }[] {
  const all = [...(snap.tethers ?? [])];
  for (const [actor, t] of client?.tethers ?? [])
    if (!all.some((x) => (x.a === actor && x.b === t.target) || (x.b === actor && x.a === t.target))) all.push({ id: t.id, a: actor, b: t.target });
  return all;
}
