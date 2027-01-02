import * as THREE from 'three';
import type { Glow } from './glows';
import { canJoin, inOrder, ParticleBatch, fitsBatch, type Seen } from './batch';

// The game's AVFX effects, from the chunk trees tools/Extract writes (assets/vfx/**.json).
// A scheduler starts timelines; a timeline runs emitters over a frame window; an emitter spawns
// particles; every property is a keyed curve over frames. The enum meanings below are read off
// the files themselves and are UNVERIFIED where noted: blend modes, facing, frame rate, curve
// interpolation and particle sizes were tuned by eye against the game, not taken from a spec.

type Tree = [string, unknown][];
type Key = [number, number, number, number, number];

const FPS = 30; // UNVERIFIED: AVFX frames per second.
// Viewer aid: draw only these particle indices.
export const debug: { only: Set<number> | null } = { only: null };
// How many of one particle, and of one child emitter, an effect holds at a time.
const MAX_PARTICLES = 160;
const MAX_RUNS = 64;
const MIN_SCALE = 1e-4;

function get<T = unknown>(t: Tree | undefined, name: string): T | undefined {
  if (!t) return undefined;
  for (const [n, v] of t) if (n === name) return v as T;
  return undefined;
}
function all<T = unknown>(t: Tree | undefined, name: string): T[] {
  return t ? t.filter(([n]) => n === name).map(([, v]) => v as T) : [];
}
function num(t: Tree | undefined, name: string, fallback = 0): number {
  const v = get(t, name);
  return typeof v === 'number' ? v : fallback;
}

// A particle's model; of several, UNVERIFIED, the first.
function modelOf(data: Tree | undefined): number {
  const listed = get<unknown>(data, 'MdNo');
  return typeof listed === 'string' ? atob(listed).charCodeAt(0) : num(data, 'MdNo', num(data, 'MNO', -1));
}

// Repeated groups flattened into one chunk ("Item", "ItPr"): each group starts with `first`. The
// file keeps one such chunk per count, each repeating the earlier ones; the last holds them all.
function groups(chunks: Tree[], first: string): Tree[] {
  const last = chunks[chunks.length - 1];
  if (!last) return [];
  const out: Tree[] = [];
  for (const pair of last) {
    if (pair[0] === first || out.length === 0) out.push([]);
    out[out.length - 1].push(pair);
  }
  return out;
}

const enum KeyType { Spline = 0, Linear = 1, Step = 2 }

// Interpolation as VFXEditor documents it: a segment takes the type of the key it ends on; a
// spline is a cubic Hermite whose tangents weigh the neighbouring slopes by the keys' X (outgoing)
// and Y (incoming), in fifteenths. A colour key's X and Y are its red and green, so its splines
// weigh 1 (UNVERIFIED).
class Curve {
  constructor(readonly keys: Key[], private readonly after = 0, private readonly color = false) {}
  static of(t: Tree | undefined, color = false): Curve | null {
    const keys = get<Key[]>(t, 'Keys');
    return keys && keys.length ? new Curve(keys, num(t, 'BvPo'), color) : null;
  }
  sample(frame: number, out: number[] = [0, 0, 0]): number[] {
    const k = this.keys, first = k[0], last = k[k.length - 1];
    const span = last[0] - first[0];
    let laps = 0;
    if (this.after > 0 && span > 0 && frame > last[0]) { laps = Math.floor((frame - last[0]) / span) + 1; frame -= laps * span; }
    if (frame <= first[0] || k.length === 1) { out[0] = first[2]; out[1] = first[3]; out[2] = first[4]; }
    else if (frame >= last[0]) { out[0] = last[2]; out[1] = last[3]; out[2] = last[4]; }
    else {
      let i = 1;
      while (frame >= k[i][0]) i++;
      const a = k[i - 1], b = k[i], f = (frame - a[0]) / Math.max(1e-6, b[0] - a[0]);
      for (let c = this.color ? 0 : 2; c < 3; c++) out[c] = b[1] === KeyType.Step ? a[c + 2] : b[1] === KeyType.Linear ? a[c + 2] + (b[c + 2] - a[c + 2]) * f : this.spline(i, c + 2, f);
    }
    if (this.after === 2 && laps) for (let c = 0; c < 3; c++) out[c] += laps * (last[c + 2] - first[c + 2]);
    return out;
  }
  private spline(i: number, c: number, t: number): number {
    const k = this.keys, a = k[i - 1], b = k[i], before = k[i - 2], next = k[i + 1];
    const weight = (v: number) => (this.color ? 1 : Math.trunc(v * 15) / 15);
    let m0 = weight(a[2]) * (b[c] - a[c]), m1 = weight(b[3]) * (b[c] - a[c]);
    if (before) m0 = (weight(a[3]) * (a[c] - before[c]) + m0) * (b[0] - a[0]) / Math.max(1, b[0] - before[0]);
    if (next) m1 = (m1 + weight(b[2]) * (next[c] - b[c])) * (b[0] - a[0]) / Math.max(1, next[0] - a[0]);
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * a[c] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * b[c] + (t3 - t2) * m1;
  }
  value(frame: number): number { return this.sample(frame, tmp3)[2]; }
  // A create count's step key leaves the count before it standing until its own frame ("8 until
  // frame 8, then none"), unless that was 0: then its value counts from just after the key before.
  // UNVERIFIED beyond the cases at emit.
  count(frame: number): number {
    const k = this.keys;
    if (frame <= k[0][0] || k.length === 1) return k[0][4];
    for (let i = 1; i < k.length; i++) {
      if (frame <= k[i][0]) return k[i][1] === KeyType.Step ? k[i - 1][4] || k[i][4] : k[i - 1][4] + (k[i][4] - k[i - 1][4]) * (frame - k[i - 1][0]) / Math.max(1e-6, k[i][0] - k[i - 1][0]);
    }
    return k[k.length - 1][4];
  }
}
const tmp3 = [0, 0, 0];

// Which axes take another's curve, by the axis-connect type (VFXEditor's AxisConnect3):
// 1 X→YZ, 2 X→Y, 3 X→Z, 4 Y→XZ, 5 Y→X, 6 Y→Z, 7 Z→XY, 8 Z→X, 9 Z→Y. [source, targets…]
const AXIS_CONNECT: [number, number[]][] = [[0, []], [0, [1, 2]], [0, [1]], [0, [2]], [1, [0, 2]], [1, [0]], [1, [2]], [2, [0, 1]], [2, [0]], [2, [1]]];

// A random spread, by VFXEditor's RandomType: both ways, up or down. It is drawn once, from the first
// key; the "always" types (3 to 5) are UNVERIFIED as that too.
function spreadOf(t: Tree | undefined, name: string): (() => number) | null {
  const most = Curve.of(get(t, name))?.keys[0][4] ?? 0, type = num(get(t, name), 'RanT') % 3;
  return most ? () => most * (type === 0 ? Math.random() * 2 - 1 : type === 1 ? Math.random() : -Math.random()) : null;
}

class Vec3Curve {
  private readonly axes: (Curve | null)[];
  private readonly spreads: ((() => number) | null)[];
  private readonly joined: [number, number[]];
  constructor(t: Tree | undefined, private readonly fallback: number) {
    this.axes = ['X', 'Y', 'Z'].map((a) => Curve.of(get(t, a)));
    const [from, to] = AXIS_CONNECT[num(t, 'ACT')] ?? AXIS_CONNECT[0];
    // A connected axis takes the source's curve even when it stores its own: files keep stale
    // values in hidden axes (a round waymark's UV scale stores 2, 1 under X→Y, and only 2, 2
    // mirrors its quarter-ring texture into a whole circle).
    for (const axis of to) this.axes[axis] = this.axes[from];
    this.spreads = ['XR', 'YR', 'ZR'].map((a) => spreadOf(t, a));
    this.joined = AXIS_CONNECT[num(t, 'ACTR')] ?? AXIS_CONNECT[0];
  }
  // What one particle adds to this curve for its whole life.
  spread(): THREE.Vector3 | null {
    if (this.spreads.every((r) => !r)) return null;
    const v = this.spreads.map((r) => r?.() ?? 0);
    for (const axis of this.joined[1]) v[axis] = v[this.joined[0]];
    return new THREE.Vector3(...v);
  }
  get empty(): boolean { return this.axes.every((a) => !a); }
  // The most an axis ever reaches, by its keys.
  most(axis: number): number { return this.axes[axis] ? Math.max(...this.axes[axis].keys.map((k) => k[4])) : this.fallback; }
  get still(): boolean { return this.axes.every((a) => !a || a.keys.length === 1); }
  sample(frame: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.axes[0]?.value(frame) ?? this.fallback, this.axes[1]?.value(frame) ?? this.fallback, this.axes[2]?.value(frame) ?? this.fallback);
  }
}

// The files' colours and textures are display values, and the game mixes effects in display
// brightness: over a circle omen in a recording, each floor pixel changes by a straight line in its
// displayed value, not in its linear light. So nothing here is decoded; see screenfx.ts.

class ColorCurve {
  private readonly rgb: Curve | null; private readonly a: Curve | null;
  private readonly scale: (Curve | null)[]; private readonly bright: Curve | null;
  constructor(t: Tree | undefined) {
    this.rgb = Curve.of(get(t, 'RGB'), true); this.a = Curve.of(get(t, 'A'));
    this.scale = ['SclR', 'SclG', 'SclB', 'SclA'].map((n) => Curve.of(get(t, n)));
    this.bright = Curve.of(get(t, 'Bri'));
  }
  sample(frame: number, out: THREE.Vector4): THREE.Vector4 {
    const c = this.rgb ? this.rgb.sample(frame, [0, 0, 0]) : [1, 1, 1];
    const b = this.bright?.value(frame) ?? 1;
    out.set(c[0] * (this.scale[0]?.value(frame) ?? 1) * b, c[1] * (this.scale[1]?.value(frame) ?? 1) * b,
      c[2] * (this.scale[2]?.value(frame) ?? 1) * b, (this.a?.value(frame) ?? 1) * (this.scale[3]?.value(frame) ?? 1));
    return out;
  }

  // What a light of this colour gives: the colour squared, times its scales and brightness.
  squared(frame: number, { x, y, z, w }: THREE.Vector4): [number, number, number] {
    const c = this.rgb ? this.rgb.sample(frame, [0, 0, 0]) : [1, 1, 1];
    return [x * c[0] * w, y * c[1] * w, z * c[2] * w];
  }
}

interface UvSet { scale: Vec3Curve; scroll: Vec3Curve; rot: Curve | null; turn: (() => number) | null }
// The random parts a particle was born with.
interface Spread { pos: THREE.Vector3 | null; rot: THREE.Vector3 | null; scl: THREE.Vector3 | null; uv: { scale: THREE.Vector3 | null; scroll: THREE.Vector3 | null; turn: number }[] }

// The particle's draw mode (RMT), VFXEditor's DrawMode.
const enum DrawMode { Blend = 0, Multiply = 1, Add = 2, Subtract = 3, Screen = 4, Reverse = 5, Opacity = 8 }

// Multiply and Screen blend premultiplied colour; three.js premultiplies in the shader.
function setBlend(m: THREE.MeshBasicMaterial, mode: number): void {
  if (mode === DrawMode.Blend) { m.blending = THREE.NormalBlending; return; }
  if (mode === DrawMode.Subtract) {
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.ReverseSubtractEquation;
    m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneFactor;
    return;
  }
  if (mode === DrawMode.Multiply) {
    // dst·(c·a + 1 − a): the colour multiplies the scene as far as it is opaque.
    m.blending = THREE.CustomBlending; m.premultipliedAlpha = true;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.DstColorFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    return;
  }
  if (mode === DrawMode.Screen) {
    m.blending = THREE.CustomBlending; m.premultipliedAlpha = true;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.OneMinusDstColorFactor; m.blendDst = THREE.OneFactor;
    return;
  }
  if (mode === DrawMode.Reverse) {
    // c·(1 − dst): the negative of the scene, tinted. A release turns the blue arena orange with it.
    m.blending = THREE.CustomBlending; m.premultipliedAlpha = true;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.OneMinusDstColorFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    return;
  }
  // Add, and the modes not drawn yet (Min, Max, Opacity and the unknown ones).
  m.blending = THREE.AdditiveBlending;
}

// A glow brighter than white leaves less than nothing when it is inverted, and that swallowed every
// glow drawn after it: a release had a black ball at its centre. This lifts it back to black.
const LIFT = new THREE.MeshBasicMaterial({ color: 0, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
const clearNegatives: THREE.Object3D['onAfterRender'] = function (this: THREE.Object3D, renderer, _scene, camera, geometry) {
  renderer.renderBufferDirect(camera, null as unknown as THREE.Scene, geometry, LIFT, this, null as never);
};

const enum Kind { Powder = 1, Windmill = 2, Line = 3, Model = 5, Polyline = 6, Quad = 8, Decal = 10, DecalRing = 11, Disc = 12, LightModel = 13, ModelSkin = 14, Dissolve = 15, Laser = 4 }

// A ribbon: a line along the particle's own axis (`axis`, by its rotation base), a tether from its binder's start to
// its goal (its texture covers `length` metres of it, so pulse and chain links keep their size however far apart its ends are), or the trail of the last `trail` frames a particle moved through, `length` metres of it at most (UNVERIFIED).
// Its width and colour go from begin over a stretch of centre to end, and across it from the edge colours to the inner ones and back (UNVERIFIED: the shares, after VFXEditor's field names).
interface StripDef { tether: boolean; trail: number; axis: THREE.Vector3; length: Curve | null; width: Curve | null; half: number; shares: (Curve | null)[]; middle: number; colors: (ColorCurve | null)[]; edges: (ColorCurve | null)[] | null }

interface DiscDef { angle: number; radius: number; width: number; rise: number[]; inner: number[]; outer: number[] }
// A model shaded by how squarely it faces the camera: begin colour (RGBA) where it faces the
// camera, end colour along the silhouette, the falloff an exponent.
// A second to fourth texture (TC2–TC4) and how it joins those before it.
interface MaskDef { texture: number; uvSet: number; wrap: [THREE.Wrapping, THREE.Wrapping]; colorToAlpha: boolean; color: number; alpha: number }
// A texture whose red and green push the UV sets it names (TD).
interface DistortDef { texture: number; uvSet: number; wrap: [THREE.Wrapping, THREE.Wrapping]; targets: boolean[]; power: Curve | null }

// A colour ramp the first texture's values are looked up in, channel by channel, moved along it by `offset`.
interface PaletteDef { texture: number; wrap: THREE.Wrapping; offset: Curve | null }

interface FresnelDef { power: number; begin: number[]; end: number[] }

interface ParticleDef {
  batches: ParticleBatch[]; // Made as needed, and kept.
  kind: number;
  disc: DiscDef | null;
  ring: { width: Curve | null; fan: number } | null;
  fresnel: FresnelDef | null;
  joins?: boolean;
  // A list of pictures it shows in turn, or one of them by chance.
  flips: { list: number[]; at: Curve | null; random: boolean } | null;
  additive: boolean;
  bare: boolean;
  drawMode: number;
  billboard: boolean;
  axisY: boolean;
  tree: boolean; // Turns about its own Y axis to show its front, however it is laid.
  base: THREE.Quaternion | null;
  order: THREE.EulerOrder;
  shift: number;
  life: number; lifeRandom: number;
  loop: [number, number];
  pos: Vec3Curve; rot: Vec3Curve; scl: Vec3Curve;
  color: ColorCurve;
  // How much of the arena's sun and ambient light it takes, 0 to 1.
  sunlit: number; ambient: number;
  texture: number; uvSet: number; uvSets: UvSet[]; wrap: [THREE.Wrapping, THREE.Wrapping]; colorToAlpha: boolean;
  tint: boolean; cutout: boolean; // Whether the first texture gives its colour and its opacity.
  distort: DistortDef | null;
  palette: PaletteDef | null;
  depthOffset: number;
  // A powder sprite's depth is taken this many of its sizes nearer the camera (CnOf): a light burst
  // half a size nearer stands before the floor it is centred on, a whole disc. UNVERIFIED: a tenth of it for sprites
  // born on a model's points, or a ring of dust on the ground covers the rocks that stand in it.
  centerOffset: number;
  side: THREE.Side;
  model: number;
  strip: StripDef | null;
  depthTest: boolean;
  depthWrite: boolean;
  // Fades out as it nears the scene behind it (DsSp, VFXEditor's Soft Particle).
  soft: boolean;
  priority: number;
  simple: SimpleDef | null;
  flat: boolean;
  masks: MaskDef[];
}

// A powder particle's "simple animation": a small particle system of its own. Every interval it
// releases sprites that fly off, fall under gravity, grow from start to end scale and pass through
// four colours: `count` in all, or alive at once where it is endless (bCrN, set on all 26 endless
// ones in the data). Where SIPT is 1 they start on the points of a model (IJMN), in turn: a ring of dust, a burst's shell.
// Direction types are UNVERIFIED (no enum is known): 1 scatters in every direction, 5, which only ones with a model
// have, flies along the point's normal, the rest rise along the emitter's Y. So are the readings of
// scale curve (an exponent on time), pivot and roll, and the order of the points.
interface SimpleDef {
  count: number; endless: boolean; perInterval: number; interval: number; intervalRandom: number; life: number;
  area: THREE.Vector3; gravity: THREE.Vector3; scatter: boolean; from: number; outward: boolean;
  scaleStart: [number, number]; scaleEnd: [number, number];
  scaleCurve: number; scaleRandom: [number, number, number, number];
  // Random height and width in one; sized by the particle and all above it; carried along by the particle.
  linked: boolean; byParent: boolean; bound: boolean;
  vmin: number; vmax: number;
  drag: THREE.Vector3; // The share of its speed a sprite keeps each frame.
  // A sprite's roll: where it starts, how fast it turns, and the random spread of each.
  roll: number; rollSpeed: number; rollRandom: number; rollSpeedRandom: number;
  pivot: [number, number]; // Its centre's distance from the point it turns about, in its own sizes.
  // Its texture is a sheet of cells: the first, a random spread of it, and the frames each shows.
  cells: [number, number]; cellRandom: number; cellInterval: number;
  colors: THREE.Vector4[]; frames: number[];
}

interface SimpleSprite { pos: THREE.Vector3; vel: THREE.Vector3; age: number; size: [number, number]; roll: number; turn: number; cell: number }

// when (CrTm): 1 makes all of `amount` (CrCn) as its emitter starts, whatever the emitter's count says; 0 makes the
// emitter's count there and then every interval; 2 makes `amount` as its emitter ends.
// `tone` (PICo): whether its particle takes its emitter's colour. 2 does and 0 does not; UNVERIFIED: 1 (109 items) read as 0,
// by a turning mark's chevrons, which stay white under an emitter that turns orange.
interface EmitterItem { enabled: boolean; target: number; probability: number; when: number; amount: number; delay: number; scaled: boolean; turned: boolean; placed: boolean; grounded: boolean; life: number; lifeRandom: number; inject: [number, number, number] | null; tone: boolean }

// UNVERIFIED reading of the injection angles (BIAX, BIAY, BIAZ): what an item makes is turned about its emitter by
// that much more than the one before it. Counts and angles go together (3 at 120 degrees, 4 at 90, 6 at 60), and Light
// Rampant's bolts leave their caster 120 degrees apart. Unread, all of them lay in one place, as many times too bright.
function injected(item: EmitterItem, nth: number, order: THREE.EulerOrder): THREE.Quaternion | null {
  const a = item.inject;
  return a && nth ? new THREE.Quaternion().setFromEuler(new THREE.Euler(a[0] * nth, a[1] * nth, a[2] * nth, order)) : null;
}

// Whether an item's particle or child emitter takes its emitters' own scale, by its influence type (PICd,
// VFXEditor's ParentInfluenceCoordOptions): the "all" types do, the two "with options" types when
// ICbS says so, initial position only (0) and none (6) do not. Without it a particle keeps only its
// owner's scale; the emitter's still spreads where its particles start. UNVERIFIED: unread for
// rotation and position. Taking it, a Maelstrom's 25 m ground glow under an emitter scaled 4
// covers the whole screen.
function takesEmitterScale(g: Tree): boolean {
  const coord = num(g, 'PICd', 1);
  return [2, 3, 4, 5, 8, 9].includes(coord) || ([1, 7].includes(coord) && num(g, 'ICbS') !== 0);
}

// Whether it takes their turn, by the same types: a release's floor glow (6, none) lies flat under an
// emitter that faces the camera. Turned with it, the floor cut the glow off along a straight line.
function takesEmitterTurn(g: Tree): boolean {
  const coord = num(g, 'PICd', 1);
  return [2, 3, 4, 5, 8, 9].includes(coord) || ([1, 7].includes(coord) && num(g, 'ICbR') !== 0);
}

// Where a shift ends up, by the order the file joins it with scale and turn (`CCOT`): 0 scale, turn, shift; 1 shift,
// scale, turn; 2 turn, shift, scale; 3 shift, turn, scale; 4 scale, shift, turn; 5 turn, scale, shift. After a shift, the
// scale counts for it too: the lightning of Kefka's charges is a decal 42 m long, begun at his feet by a shift of half
// its own length. UNVERIFIED: which of 1 to 3 is which, and 4.
function shifted(at: THREE.Vector3, scale: THREE.Vector3, turn: THREE.Quaternion, order: number): THREE.Vector3 {
  if (order === 3 || order === 4) at.applyQuaternion(turn);
  if (order >= 1 && order <= 3) at.multiply(scale);
  if (order === 1) at.applyQuaternion(turn);
  return at;
}

// An emitter's scale as a particle turned by `turn` inside it sees it, axis by axis: the ring of a spread marker lies
// in a quad turned flat, and an emitter 0.83 wide and deep but 1 high made it an ellipse. UNVERIFIED for a turn that
// is not a right angle, where the game may skew the particle.
function along(scale: THREE.Vector3, turn: THREE.Quaternion): THREE.Vector3 {
  if (scale.x === scale.y && scale.y === scale.z) return scale;
  const e = m2.makeRotationFromQuaternion(turn).elements, { x, y, z } = scale;
  const seen = (i: number) => e[i] * e[i] * x + e[i + 1] * e[i + 1] * y + e[i + 2] * e[i + 2] * z;
  return scale.set(seen(0), seen(4), seen(8));
}

interface EmitterDef {
  kind: number;
  order: THREE.EulerOrder;
  shift: number;
  // Rotation base 4/8: the emitter turns about Y to face the camera; 5/6: faces it fully.
  facing: 'axisY' | 'camera' | null;
  life: number;
  loop: [number, number];
  count: Curve | null; interval: Curve | null;
  sound: string | null;
  pos: Vec3Curve; rot: Vec3Curve; scl: Vec3Curve;
  color: ColorCurve | null;
  radius: Curve | null; length: Curve | null; model: number;
  ring: number; // Its divisions, if it sends what it makes round them in turn.
  scatters: boolean; // Sends from any of its model's points, not from each in turn.
  most: number; // How many of its particles and child emitters live at once (ClCn). At that, it makes no more.
  particles: EmitterItem[];
  emitters: EmitterItem[];
  effector: number;
}

// Effectors, by VFXEditor's EffectorType: 0 lights the arena, 6 and 9 shake the camera, 7 blurs the screen
// radially. An emitter names the one it carries; it runs with the emitter and sits where it is.
const enum EffectorKind { PointLight = 0, CameraQuakeVariable = 6, RadialBlur = 7, CameraQuake = 9 }
interface EffectorDef {
  kind: number;
  length: Curve | null; strength: Curve | null; gradation: Curve | null; inner: Curve | null; outer: Curve | null;
  fade: [number, number];
  color: ColorCurve | null; fall: number; loop: [number, number];
  attenuation: Curve | null; radiusIn: Curve | null; radiusOut: Curve | null; offset: Vec3Curve;
  // The last frame any of its curves keys.
  end: number;
}
interface EffectorRun { def: EffectorDef; run: EmitterRun; age: number; life: number }

export interface RadialBlur { center: THREE.Vector3; length: number; strength: number; gradation: number; inner: number; outer: number }


interface TimelineItem { enabled: boolean; start: number; end: number; emitter: number; binder: number; clip: number }
interface TimelineDef { loop: [number, number]; binder: number; items: TimelineItem[]; clips: Clip[] }
// An order a timeline gives its effect. KILL: these timelines end, over `frames`; TRG: fire a trigger; ULLP:
// particles leave their loops; END: the effect ends. A timeline that starts by itself is its place from 1, one of trigger n is -1 - n.
interface Clip { kind: string; values: number[] }
function clipOf(data: string): Clip {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), view = new DataView(bytes.buffer);
  return { kind: String.fromCharCode(...bytes.slice(0, 4).reverse()).trim(), values: [4, 8, 12, 16].map((at) => view.getInt32(at, true)) };
}
// One playing of a timeline.
interface Track { id: number; start: number; timeline: TimelineDef; begun: Set<string>; killed?: { at: number; frames: number } }
// `body`: how high up the actor's body the point sits, as a share of its height; 0 is its feet.
// BPT 0 caster, 1 target; BPTP 0 origin, 1 fit to ground, 2 damage circle, 3 a bind point by id
// (BPID): a place on a bone (bindpoints.json), or a height for a figure without one.
// bound: for good, not just at the start (binder Life -1, as a stack marker that goes with its player).
interface BinderPoint { target: boolean; bound: boolean; point: number | null; body: number; offset: Vec3Curve }

// Bind point ids (VFXEditor's list) as a share of the body's height, for figures whose bones are not
// known: stand-ins, and those not extracted with their bind points.
const BIND_POINT_HEIGHT: Record<number, number> = {
  0: 0, 71: 0, 34: 0.03, 35: 0.03, 10: 0.2, 11: 0.2, 31: 0.55, 32: 0.5, 33: 0.5, 77: 0.5, 78: 0.5, 8: 0.6, 9: 0.6,
  30: 0.6, 16: 0.6, 28: 0.75, 29: 0.75, 6: 0.82, 7: 0.82, 1: 0.92, 27: 0.93, 43: 0.93, 44: 0.93, 26: 0.95, 25: 1, 42: 1.1,
};
// carry: a linear binder's place for its emitters along the line from start (0) to goal (1).
// UNVERIFIED as read: the Quicken/Slow tethers' clock, at 0.5, hangs halfway along the tether.
// lens: a camera binder's distance along the view (negative in front): it holds its emitters before
// the lens, where a release's quads cover the screen and wash it white.
// A file without one leaves the distance to the emitter: 39 do, and Mirror, Mirror's tint stood under the boss as a bar.
// grows: its emitters take the model scale of whoever it is bound to (bTSc): the dark sphere of a
// release on the ×3.2 Oracle then reaches past the camera, as in game. UNVERIFIED: its bias (bVSb),
// not read.
interface BinderDef { start: BinderPoint; goal: BinderPoint; carry: Curve | null; lens: Curve | null; grows: boolean }
// Quads 10 cm from the camera would fall before its near plane; larger and as much further off,
// they look the same.
const LENS_SCALE = 5;

// The limit cut numbers. UNVERIFIED, by eye against recordings of two fights: how much of their light shows. In full, the
// page's glow washed their patterned dots together into white, where the game keeps them apart.
export const NUMBERS = /^vfx\/lockon\/eff\/(m0361trg_a\d|sph_lockon\d_num|r1fz_lockon_num)/, NUMBER_TONE = 0.6;

class EffectDef {
  readonly timelines: TimelineDef[];
  // Its timelines that start by themselves, and those that wait for a trigger, by number.
  readonly starts: { id: number; start: number; timeline: number }[];
  readonly triggers: { start: number; timeline: number }[];
  readonly emitters: EmitterDef[];
  readonly particles: ParticleDef[];
  readonly binders: BinderDef[];
  readonly effectors: (EffectorDef | null)[];
  readonly textures: string[];
  readonly models: THREE.BufferGeometry[];
  readonly modelVertices: Float32Array[];
  // A model emitter's own points, each a position and normal: its particles start on them.
  readonly emitPoints: Float32Array[];
  // The file's own offset and scale for the whole effect, inside its owner's: a circle omen's
  // rings count fiftieths of the radius, a waymark is drawn at 0.8.
  readonly revised: THREE.Matrix4;
  readonly softRange: number;
  // Among particles of one priority that don't lie on the floor, UNVERIFIED: 0 in the order of the file's emitters and
  // their items, then by birth (3,290 of 3,457 files), 1 the other way round, 2 farthest first.
  readonly drawOrder: number;
  readonly tint: THREE.Color;

  constructor(tree: Tree, private readonly base: string, readonly omen = false, tone = 1) {
    const root = get<Tree>(tree, 'AVFX')!;
    this.revised = new THREE.Matrix4().compose(
      new THREE.Vector3(num(root, 'RvPx'), num(root, 'RvPy'), num(root, 'RvPz')), new THREE.Quaternion(),
      new THREE.Vector3(num(root, 'RvSx', 1), num(root, 'RvSy', 1), num(root, 'RvSz', 1)));
    this.tint = new THREE.Color(num(root, 'RvR', 1), num(root, 'RvG', 1), num(root, 'RvB', 1)).multiplyScalar(tone);
    this.drawOrder = num(root, 'DwOT');
    this.softRange = Math.max(0.01, num(root, 'SPFR', 1));
    const schd = all<Tree>(root, 'Schd')[0];
    this.starts = groups(all<Tree>(schd, 'Item'), 'bEna')
      .map((g, i) => ({ id: i + 1, enabled: num(g, 'bEna') !== 0, start: num(g, 'StTm'), timeline: num(g, 'TlNo', -1) }))
      .filter((s) => s.enabled && s.timeline >= 0);
    // The triggers come after a repeat of the items.
    this.triggers = groups(all<Tree>(schd, 'Trgr'), 'bEna').slice(num(schd, 'ItCn'))
      .map((g) => ({ start: num(g, 'StTm'), timeline: num(g, 'bEna') !== 0 ? num(g, 'TlNo', -1) : -1 }));
    this.timelines = all<Tree>(root, 'TmLn').map((t) => ({
      clips: all<string>(t, 'Clip').map(clipOf),
      loop: [num(t, 'LpSt'), num(t, 'LpEd')],
      binder: num(t, 'BnNo', -1),
      items: groups(all<Tree>(t, 'Item'), 'bEna').map((g) => ({
        enabled: num(g, 'bEna') !== 0, start: num(g, 'StTm'), end: num(g, 'EdTm'), emitter: num(g, 'EmNo', -1), binder: num(g, 'BdNo', -1), clip: num(g, 'ClNo', -1),
      })),
    }));
    this.emitters = all<Tree>(root, 'Emit').map((e) => {
      const data = get<Tree>(e, 'Data');
      const items = (name: string) => groups(all<Tree>(e, name), 'bEnb').map((g) => ({
        enabled: num(g, 'bEnb') !== 0, target: num(g, 'TgtB', -1), probability: num(g, 'CrPr', 100), when: num(g, 'CrTm', 1), amount: num(g, 'CrCn', 1), delay: num(g, 'GenD'), scaled: takesEmitterScale(g), turned: takesEmitterTurn(g), placed: num(g, 'PICd', 1) !== 6, grounded: num(g, 'PICd', 1) === 7,
        // An item may replace its particle's own lifetime, and the particle's curves stretch to it.
        life: num(g, 'bOvr') !== 0 ? num(g, 'OvrV') : -1, lifeRandom: num(g, 'OvrR'),
        inject: num(g, 'BIAX') || num(g, 'BIAY') || num(g, 'BIAZ') ? [num(g, 'BIAX'), num(g, 'BIAY'), num(g, 'BIAZ')] as [number, number, number] : null,
        tone: num(g, 'PICo') === 2,
      }));
      const particles = items('ItPr');
      return {
        kind: num(e, 'EVT'),
        most: num(e, 'ClCn') > 0 ? num(e, 'ClCn') : Infinity,
        order: eulerOrder(num(e, 'ROT', 2)), shift: num(e, 'CCOT'),
        facing: [4, 8].includes(num(e, 'RBDT')) ? 'axisY' : [5, 6].includes(num(e, 'RBDT')) ? 'camera' : null,
        life: num(get(e, 'Life'), 'Val', -1),
        loop: [num(e, 'LpSt'), num(e, 'LpEd')] as [number, number],
        count: Curve.of(get(e, 'CrC')), interval: Curve.of(get(e, 'CrI')),
        pos: new Vec3Curve(get(e, 'Pos'), 0), rot: new Vec3Curve(get(e, 'Rot'), 0), scl: new Vec3Curve(get(e, 'Scl'), 1),
        color: get(e, 'Col') ? new ColorCurve(get(e, 'Col')) : null,
        radius: Curve.of(get(data, 'Rads')) ?? Curve.of(get(data, 'Rad')), length: Curve.of(get(data, 'Len')), model: num(data, 'MdNo', -1),
        scatters: num(e, 'EVT') === 5 && num(data, 'GeMT') % 2 === 0,
        ring: num(e, 'EVT') === 4 && num(data, 'GeMT') === 3 ? num(data, 'DivX') : 0,
        // The emitter items come after a repeat of the particle items.
        particles, emitters: items('ItEm').slice(particles.length), effector: num(e, 'EfNo', -1),
        // UNVERIFIED: a sound number other than 0 names a later sound of the file, which is not extracted.
        sound: num(e, 'SdNo', -1) === 0 ? get<string>(e, 'SdNm') ?? null : null,
      };
    });
    this.particles = all<Tree>(root, 'Ptcl').map((p) => {
      const data = get<Tree>(p, 'Data');
      const tc1 = get<Tree>(p, 'TC1');
      const life = get<Tree>(p, 'Life');
      const rmt = num(p, 'RMT');
      const listed = tc1 && num(tc1, 'bEna') ? get<unknown>(tc1, 'TLst') : null;
      const flips = typeof listed === 'string' ? { list: Array.from(atob(listed), (c) => c.charCodeAt(0)), at: Curve.of(get(tc1, 'TxN')), random: num(get(tc1, 'TxNR'), 'KeyC') > 0 } : null;
      const rbdt = num(p, 'RBDT');
      return {
        kind: num(p, 'PrVT'),
        disc: num(p, 'PrVT') === Kind.Disc ? discOf(data) : null,
        ring: num(p, 'PrVT') === Kind.DecalRing ? { width: Curve.of(get(data, 'WID')), fan: num(data, 'RF', 1) } : null,
        fresnel: num(p, 'PrVT') === Kind.Model && num(data, 'FrsT') !== 0 ? fresnelOf(data) : null,
        batches: [], additive: rmt !== 0,
        // UNVERIFIED: 9 to 12 are 1 to 4 again, by what their effects look like.
        drawMode: rmt > DrawMode.Opacity ? rmt - DrawMode.Opacity : rmt,
        // Rotation bases: 5 screen, 6 camera, and 7 move-direction billboards face the
        // camera; 4 and 8 turn only about Y, and 9 about its own axis (see draw); the rest follow the world.
        // A windmill with none faces it too: a Maelstrom's darkening glow surrounds its hourglass from every side.
        billboard: [5, 6, 7].includes(rbdt) || (rbdt === 10 && num(p, 'PrVT') === Kind.Windmill),
        axisY: rbdt === 4 || rbdt === 8,
        tree: rbdt === 9,
        base: num(p, 'PrVT') === Kind.Quad ? QUAD_BASE[rbdt] ?? null : null,
        order: eulerOrder(num(p, 'RoOT', 2)), shift: num(p, 'CCOT'),
        life: num(life, 'Val', -1), lifeRandom: num(life, 'ValR'),
        loop: [num(p, 'LpSt'), num(p, 'LpEd')] as [number, number],
        pos: new Vec3Curve(get(p, 'Pos'), 0), rot: new Vec3Curve(get(p, 'Rot'), 0), scl: new Vec3Curve(get(p, 'Scl'), 1),
        color: new ColorCurve(get(p, 'Col')),
        sunlit: num(p, 'DlAR') / 100, ambient: num(p, 'EvAR') / 100,
        // Chunks holding their default value are left out of the file, so a missing index is 0.
        texture: tc1 && num(tc1, 'bEna') ? flips?.list[0] ?? num(tc1, 'TLst', num(tc1, 'TxNo', 0)) : -1,
        flips,
        masks: ['TC2', 'TC3', 'TC4'].map((name) => get<Tree>(p, name))
          .filter((t) => num(t, 'bEna') && num(t, 'TxNo', -1) >= 0)
          .map((t) => ({
            texture: num(t, 'TxNo'), uvSet: num(t, 'UvSN'), wrap: wraps(t),
            colorToAlpha: num(t, 'bC2A') !== 0, color: num(t, 'TCCT'), alpha: num(t, 'TCAT'),
          })),
        distort: distortOf(get<Tree>(p, 'TD')),
        palette: paletteOf(get<Tree>(p, 'TP')),
        // UNVERIFIED: culling 1 keeps a model's outer faces, 2 its inner ones (a release's dark
        // sphere is a backdrop, not a ball over the arena).
        side: num(p, 'CulT') === 1 ? THREE.FrontSide : num(p, 'CulT') === 2 ? THREE.BackSide : THREE.DoubleSide,
        depthOffset: num(p, 'DpOf'),
        centerOffset: num(p, 'PrVT') === Kind.Powder ? num(data, 'CnOf') * (num(get<Tree>(p, 'Smpl'), 'SIPT') === 1 ? 0.1 : 1) : 0,
        wrap: wraps(tc1),
        colorToAlpha: num(tc1, 'bC2A') !== 0, tint: num(tc1, 'TCCT', 1) !== 0, cutout: num(tc1, 'TCAT', 1) !== 0,
        uvSet: num(tc1, 'UvSN'),
        uvSets: all<Tree>(p, 'UvSt').map((u) => ({ scale: new Vec3Curve(get(u, 'Scl'), 1), scroll: new Vec3Curve(get(u, 'Scr'), 0), rot: Curve.of(get(u, 'Rot')) ?? Curve.of(get(get<Tree>(u, 'Rot'), 'X')), turn: spreadOf(u, 'RotR') }))
          // UNVERIFIED: a powder shows its whole picture unless its layout moves. 89 of them carry the double,
          // half-shifted layout of a quarter ring with a whole glow, which it would cut in four (the pale
          // faces of the Quicken and Slow clocks).
          .map((u) => (num(p, 'PrVT') === Kind.Powder && u.scale.still && u.scroll.still ? { ...u, scale: new Vec3Curve(undefined, 1), scroll: new Vec3Curve(undefined, 0) } : u)),
        model: modelOf(data), bare: [Kind.Model, Kind.LightModel].includes(num(p, 'PrVT')) && modelOf(data) < 0,
        strip: STRIPS.includes(num(p, 'PrVT')) ? stripOf(num(p, 'PrVT'), data, rbdt) : null,
        depthTest: num(p, 'DsDt', 1) !== 0,
        depthWrite: num(p, 'DsDw') !== 0,
        soft: num(p, 'DsSp') !== 0 && num(p, 'DsDt', 1) !== 0,
        priority: num(p, 'DwPr'),
        simple: num(p, 'PrVT') === Kind.Powder ? simpleOf(get<Tree>(p, 'Smpl')) : null,
        // UNVERIFIED: rotation base None keeps a powder sprite in its emitter's plane, flat on the
        // ground (a numbered waymark's rising squares).
        flat: rbdt === 10,
      };
    });
    this.effectors = all<Tree>(root, 'Efct').map((e) => {
      const kind = num(e, 'EfVT');
      if (![EffectorKind.PointLight, EffectorKind.CameraQuakeVariable, EffectorKind.RadialBlur, EffectorKind.CameraQuake].includes(kind)) return null;
      const data = get<Tree>(e, 'Data');
      const c = (name: string) => Curve.of(get(data, name));
      const def: EffectorDef = {
        kind, length: c('Len'), strength: c('Str'), gradation: c('Gra'), inner: c('IRad'), outer: c('ORad'),
        fade: [num(data, 'FSDc'), num(data, 'FEDc')],
        color: kind === EffectorKind.PointLight ? new ColorCurve(get(data, 'Col')) : null, fall: num(data, 'Attn', 2), loop: [num(e, 'LpSt'), num(e, 'LpEd')],
        attenuation: c('Att'), radiusIn: c('RdI'), radiusOut: c('RdO'), offset: new Vec3Curve(get(data, 'Pos'), 0),
        end: 0,
      };
      const curves = [Curve.of(get(get<Tree>(data, 'Col'), 'Bri')), def.length, def.strength, def.gradation, def.inner, def.outer, def.attenuation];
      const offset = get<Tree>(data, 'Pos');
      for (const axis of ['X', 'Y', 'Z']) curves.push(Curve.of(get(offset, axis)));
      def.end = Math.max(1, ...curves.map((k) => (k ? k.keys[k.keys.length - 1][0] : 0)));
      return def;
    });
    this.binders = all<Tree>(root, 'Bind').map((b) => {
      const point = (name: string): BinderPoint => {
        const prp = get<Tree>(b, name);
        const type = num(prp, 'BPTP');
        const body = type === 3 ? BIND_POINT_HEIGHT[num(prp, 'BPID', 3)] ?? 0.5 : type === 2 ? 0.5 : 0;
        return { target: num(prp, 'BPT') === 1, bound: num(b, 'Life', -1) < 0, point: type === 3 ? num(prp, 'BPID', 3) : null, body, offset: new Vec3Curve(get(prp, 'Pos'), 0) };
      };
      return { start: point('PrpS'), goal: point('PrpG'), carry: num(b, 'BnVr') === 1 ? Curve.of(get(get<Tree>(b, 'Data'), 'COF')) ?? null : null,
        grows: num(b, 'bTSc') !== 0,
        lens: num(b, 'BnVr') === 3 ? Curve.of(get(get<Tree>(b, 'Data'), 'Dst')) ?? new Curve([[0, KeyType.Linear, 0, 0, 0]]) : null };
    });
    this.textures = all<string>(root, 'Tex');
    this.modelVertices = [];
    this.emitPoints = [];
    this.models = all<Tree>(root, 'Modl').map((m) => {
      const v = get<{ pos: number[]; nrm: number[]; col: number[]; uv: number[] }>(m, 'VDrw');
      const idx = get<number[]>(m, 'VIdx');
      const g = new THREE.BufferGeometry();
      this.emitPoints.push(emitPoints(get<string>(m, 'VEmt')));
      if (!v || !idx) { this.modelVertices.push(new Float32Array()); return g; }
      const pos = new Float32Array(v.pos);
      this.modelVertices.push(pos);
      // UNVERIFIED: model UVs are stored about 0 (most span -0.5..0.5); shifted, they map their
      // textures as a decal's unit square does, and clamped gradients stop reading only their edges.
      const count = pos.length / 3, stride = v.uv.length / count;
      const layout = (n: number): Float32Array => {
        const uv = new Float32Array(count * 2);
        for (let i = 0; i < count; i++) { uv[i * 2] = v.uv[i * stride + n * 2] + 0.5; uv[i * 2 + 1] = 0.5 - v.uv[i * stride + n * 2 + 1]; }
        return uv;
      };
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(layout(0), 2));
      // A model whose texture layouts differ carries all four, one for each UV set.
      if (stride === 8) for (const n of [1, 2, 3]) g.setAttribute(`layout${n}`, new THREE.BufferAttribute(layout(n), 2));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(v.col), 4));
      if (v.nrm?.length) {
        const stride = v.nrm.length / (pos.length / 3), nrm = new Float32Array(pos.length);
        for (let i = 0; i < pos.length / 3; i++) for (let k = 0; k < 3; k++) nrm[i * 3 + k] = v.nrm[i * stride + k];
        g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      }
      g.setIndex(idx);
      return g;
    });
  }

  loadTextures(): Promise<unknown> {
    return Promise.all(this.textures.map((_, i) => { this.texture(i); return pictures.get(this.url(i))?.arrived; }));
  }

  // A copy per particle, each with its own UV scroll; copies made before the image arrives are
  // refreshed when it does.
  private url(index: number): string { return `${this.base}${this.textures[index].replace(/\.atex$/, '.png')}`; }

  texture(index: number): THREE.Texture | null {
    if (index < 0 || index >= this.textures.length) return null;
    const url = this.url(index);
    let entry = pictures.get(url);
    if (!entry) {
      const copies: THREE.Texture[] = [];
      let arrive = (): void => {};
      const arrived = new Promise<void>((resolve) => { arrive = resolve; });
      const source = loader.load(url, () => {
        entry!.ready = true;
        for (const c of copies) c.version++;
        copies.length = 0;
        arrive();
      }, undefined, arrive);
      source.colorSpace = THREE.NoColorSpace;
      source.anisotropy = 4;
      entry = { source, copies, ready: false, arrived };
      pictures.set(url, entry);
    }
    // Copies share the image, but three.js marks it changed with each copy, and would upload it
    // again for every particle spawned.
    const image = entry.source.source, version = image.version;
    const copy = entry.source.clone();
    image.version = version;
    if (!entry.ready) { copy.version = 0; entry.copies.push(copy); }
    return copy;
  }
}

const loader = new THREE.TextureLoader();
// Every effect file's pictures by address: many files show the same ones.
const pictures = new Map<string, { source: THREE.Texture; copies: THREE.Texture[]; ready: boolean; arrived: Promise<void> }>();

// Where an effect sits: its owner (a world spot or an actor) and, for binders, the target.
// tools/Extract/Tmb.cs: per action, its cast effect and timeline keys; per timeline, its effects.
export interface ActionFx { castVfx?: string; cast?: string; release?: string; hit?: string }
export interface TimelineFx { time: number; duration: number; path: string; origin: number; bind: number; origin2: number; bind2: number; scale: number[]; rotation: number[]; position: number[] }
// A timeline fading its actor: from `time`, over `frames`, between two visibilities.
export interface Part { time: number; frames: number; number: number; shown: boolean }
export interface Fade { time: number; frames: number; from: number; to: number }
function timelinePath(key: string, skeleton: string | null): string { return `chara/action/${key.replace('[SKL_ID]', skeleton ?? '')}.tmb`; }
// Where a list by timeline keeps what an actor plays: the timeline's own, and what its skeleton's motion adds to one all share.
function timelinePlaces(key: string, skeleton: string | null): string[] {
  const path = timelinePath(key, skeleton);
  return skeleton && !key.includes('[SKL_ID]') ? [path, `${path}@${skeleton}`] : [path];
}
const ONE_SHOT_LIMIT = 20;
const OMEN_FADE = 7; // Frames, as the exaline's strips leave in the recording.

export interface Anchor {
  position(out: THREE.Vector3): THREE.Vector3;
  rotation(): number;
  // A full orientation, for scenery the layout tilts; replaces the turn about Y.
  orientation?: THREE.Quaternion;
  scale?: THREE.Vector3;
  target?(out: THREE.Vector3): THREE.Vector3 | null;
  // Where the target is now, if `target` is only where it stood.
  targetNow?(out: THREE.Vector3): THREE.Vector3 | null;
  // Height of the owner's or the target's body centre above its feet.
  bodyHeight?(target: boolean): number;
  // From the owner's or the target's feet to one of its bind points; false when it is not known.
  bindPoint?(point: number, target: boolean, out: THREE.Vector3): boolean;
  bodyScale?(target: boolean): number;
  // Whether the owner has left: what its ended emitters made then stays where it is.
  gone?(): boolean;
}

interface Particle {
  def: ParticleDef;
  age: number; life: number;
  pace: number; // How fast it ages, for one whose emitter gives it another life.
  loose: boolean; // Let go of the loop inside its life (holds).
  origin: THREE.Vector3;
  onPoint: boolean;
  listed: number; // The place of its emitter in the file, then of its item there.
  emitter: EmitterRun;
  object: THREE.Object3D;
  material: THREE.MeshBasicMaterial;
  masks: { def: MaskDef; texture: THREE.Texture }[];
  flips: THREE.Texture[] | null; flip: number;
  trail?: THREE.Vector3[]; // Where it has been, the newest first.
  sprites?: SimpleSprite[];
  // All of a particle's sprites in one draw: a burst can hold thousands.
  spriteMesh?: THREE.InstancedMesh;
  nextSprite: number;
  released: number;
  scaled: boolean;
  turned: boolean;
  injected: THREE.Quaternion | null;
  // Lies on the ground below its emitter (influence type 7): the glow under a floating orb. UNVERIFIED: read for what does
  // not face the camera only.
  grounded: boolean;
  placed: boolean; // Takes something from its emitter; otherwise it stands at its owner's feet.
  tone: boolean;
  soft: { value: number } | null;
  distort: { texture: THREE.Texture; power: { value: number } } | null;
  palette: { texture: THREE.Texture; offset: { value: number } } | null;
  joined: boolean; // Drawn this frame by a batch instead of its own mesh.
  spread: Spread;
  middle: THREE.Vector3; reach: number; // The sphere its sprites fill.
  seen: Drawn | null;
}

interface Drawn extends Seen { particle: Particle; effect: Effect }
// Effects draw after characters, floor markers and the target ring.
const EFFECT_ORDER = 6;
const STRIPS = [Kind.Polyline, Kind.Laser];
// Not shapes of their own: they recolour or hide the character, weapon or floor the effect is on.
// UNVERIFIED: a line's count (LnCT) is 0 in all 150 of them, and the recording shows none where Banish III has one 12 m long.
const UNDRAWN: number[] = [Kind.ModelSkin, Kind.Dissolve, Kind.Line];
// Glows add up the same in any order, and so do screens.
function commutes(a: number, b: number): boolean { return a === b && (a === DrawMode.Add || a === DrawMode.Screen); }

interface EmitterRun {
  sent?: number; // How many it has sent from its points or round its ring, its items taking turns.
  waits?: boolean; // For its interval to rise above 0.
  def: EmitterDef;
  age: number;
  life: number;
  track?: Track;
  next: number;
  matrix: THREE.Matrix4;
  rotation: THREE.Quaternion;
  binder: BinderDef | null;
  lens: boolean; // Held before the camera, by its own binder or its parent's: placed in camera space.
  spread: Pick<Spread, 'pos' | 'rot' | 'scl'>;
  size: number; // What its binder's owner scales it by; a child has its parent's.
  done: boolean;
  alive: number; // Its particles and child emitters.
  carries: number; // Those, and child emitters that are over but carry something themselves.
  created: Map<EmitterItem, number>;
  pending: { at: number; start: (frame: number) => void }[];
  // A child emitter rides its parent, from one of the parent model's emit points.
  parent?: { run: EmitterRun; at: THREE.Vector3; scaled: boolean; turned: boolean; injected: THREE.Quaternion | null };
}

// A curve's first value: a disc's shape and colours are read as constants. Keys are
// [frame, type, x, y, z]; one-value curves keep theirs in z.
function firstKey(curve: Tree | undefined, fallback: number[]): number[] {
  const k = get<number[][]>(curve, 'Keys')?.[0];
  return k ? k.slice(2) : fallback;
}

function rgbaOf(data: Tree | undefined, name: string): number[] {
  const e = get<Tree>(data, name);
  return [...firstKey(get<Tree>(e, 'RGB'), [1, 1, 1]), firstKey(get<Tree>(e, 'A'), [1, 1, 1])[2]];
}

// UNVERIFIED: FrC read as the exponent of (1 − facing); the Maelstrom's orbs (begin alpha 0,
// exponent 5–8) then glow only toward their rims instead of showing as solid white balls.
function fresnelOf(data: Tree | undefined): FresnelDef {
  return { power: firstKey(get<Tree>(data, 'FrC'), [0, 0, 1])[2], begin: rgbaOf(data, 'ColB'), end: rgbaOf(data, 'ColE') };
}

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
function stripOf(kind: number, data: Tree | undefined, base: number): StripDef {
  const curve = (name: string) => Curve.of(get(data, name)), color = (name: string) => (get(data, name) ? new ColorCurve(get(data, name)) : null);
  const poly = kind === Kind.Polyline, points = num(data, 'PnC');
  return {
    tether: poly && num(data, 'bCtg') !== 0, trail: poly && num(data, 'bCtg') === 0 && num(data, 'LnCT') !== 0 ? points : 0, axis: AXES[base] ?? AXES[2], length: curve('Len'),
    // A polyline's width counts to both sides, as a disc's does. UNVERIFIED: a laser's is its whole width.
    width: curve(poly ? 'Wd' : 'Wdt'), half: poly ? 1 : 0.5, shares: poly ? ['WdB', 'WdC', 'WdE'].map(curve) : [null, null, null],
    middle: points > 0 ? Math.min(1, num(data, 'PnCC') / points) : 0,
    colors: kind === Kind.Laser ? [null, null, null] : poly ? ['ColB', 'ColC', 'ColE'].map(color) : ['ColB', 'ColB', 'ColE'].map(color),
    edges: poly && num(data, 'bEdg') !== 0 ? ['CoEB', 'CoEC', 'CoEE'].map(color) : null,
  };
}

function discOf(data: Tree | undefined): DiscDef {
  const edge = (name: string) => rgbaOf(data, name);
  return { angle: firstKey(get<Tree>(data, 'Ang'), [0, 0, Math.PI * 2])[2], radius: firstKey(get<Tree>(data, 'RB'), [0, 0, 1])[2], width: firstKey(get<Tree>(data, 'WB'), [0, 0, 1])[2],
    rise: ['HBI', 'HBO'].map((n) => firstKey(get<Tree>(data, n), [0, 0, 0])[2]), inner: edge('CEI'), outer: edge('CEO') };
}

// A disc (or, narrower than its radius, a ring band) on the ground, swept through
// its angle, shaded from its inner edge's colour and alpha to its outer one's. U runs outward and
// V around: every disc in the game data has few points along U (2–7) and many along V (24–60),
// and the Maelstrom's ramp then draws the thin white ring the game shows rather than a broad arc.
// The width counts to both sides of the radius: the Maelstrom's ring and the Oracle's black ball
// then have the recorded size. UNVERIFIED: U's direction (inner edge 0).
// Its radius, width and edge heights are read at their first keys.
const discCache = new Map<string, THREE.BufferGeometry>();
function discGeometry(d: DiscDef): THREE.BufferGeometry {
  const key = JSON.stringify(d);
  const cached = discCache.get(key);
  if (cached) return cached;
  const segments = Math.max(4, Math.ceil(64 * Math.min(1, Math.abs(d.angle) / (Math.PI * 2))));
  const inner = Math.max(0, d.radius - d.width), outer = d.radius + d.width;
  const pos: number[] = [], uv: number[] = [], color: number[] = [], index: number[] = [];
  for (let s = 0; s <= segments; s++) {
    // From its X axis on: so read, the sectors of 20 files lie straight ahead of their caster or straight behind it.
    // Centred ahead instead, half of the Oracle's Twin Stillness lit a quarter turn away from the cleave.
    const a = Math.PI / 2 + (s / segments) * d.angle;
    for (const [r, c, v] of [[inner, d.inner, 0], [outer, d.outer, 1]] as [number, number[], number][]) {
      pos.push(Math.sin(a) * r, d.rise[v], Math.cos(a) * r);
      uv.push(v, s / segments);
      color.push(c[0], c[1], c[2], c[3]);
    }
  }
  for (let s = 0; s < segments; s++) { const i = s * 2; index.push(i, i + 1, i + 2, i + 2, i + 1, i + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  g.setIndex(index);
  discCache.set(key, g);
  return g;
}

const quad = new THREE.PlaneGeometry(1, 1);

// A windmill: four blades meeting at its centre, each a quarter of the unit square whose texture
// runs from U 1, V 0 (the corner a quarter-glow texture is bright in) at the centre out to the rim,
// mirrored blade to blade. UNVERIFIED: the layout; read as one quad, the Maelstrom's darkening
// glow showed its bright corner cut off by the quad's edge.
const windmill = (() => {
  const pos: number[] = [], uv: number[] = [], index: number[] = [];
  for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const i = pos.length / 3;
    for (const [x, y] of [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]]) {
      pos.push(sx * x, sy * y, 0);
      uv.push(1 - 2 * x, 2 * y);
    }
    index.push(...(sx * sy > 0 ? [i, i + 1, i + 2, i, i + 2, i + 3] : [i, i + 2, i + 1, i, i + 3, i + 2]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
})();
const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
// A decal's texture runs from its +X, +Z corner (apricot_decal.shpk).
const decal = flat.clone().rotateY(Math.PI);

// A decal ring on the ground: a band from 0.5 − width to 0.5 + width, open to a fan about +Z that keeps
// what cos(angle) ≥ 1 − 2·fan. Its texture runs along U from the rim (0) to the middle and around along V.
// The band and fan are read from the game's shader (apricot_decal_ring.shpk), the direction from how Kefka's
// tank buster cone opens.
const ringCache = new Map<string, THREE.BufferGeometry>();
function ringGeometry(width: number, fan: number): THREE.BufferGeometry {
  const key = `${width.toFixed(3)},${fan}`, cached = ringCache.get(key);
  if (cached) return cached;
  const half = Math.acos(THREE.MathUtils.clamp(1 - 2 * fan, -1, 1)), segments = Math.max(4, Math.ceil(64 * half / Math.PI));
  const low = 0.5 - width, inner = Math.max(0, low), outer = 0.5 + width;
  // Bands between its edges, each a little narrower: in one wide band every segment's picture leans, and a breath breaks up into strips.
  const rims = [inner];
  for (let d = outer; d > Math.max(inner, 0.01); d *= 0.7) rims.splice(1, 0, d);
  const pos: number[] = [], uv: number[] = [], index: number[] = [];
  for (let s = 0; s <= segments; s++) {
    const a = half * (2 * s / segments - 1);
    for (const d of rims) { pos.push(Math.sin(a) * d, 0, Math.cos(a) * d); uv.push(width > 0 ? (outer - d) / (2 * width) : 0, 0.5 - a / (Math.PI * 2)); }
    if (s > 0) for (let n = 1; n < rims.length; n++) { const i = s * rims.length + n - 1, h = i - rims.length; index.push(h, h + 1, i, i, h + 1, i + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  ringCache.set(key, g);
  return g;
}
const wholeDisk = ringGeometry(0.5, 1);

export class Effect {
  readonly group = new THREE.Group();
  readonly lens = new THREE.Group();
  private frame = 0;
  private readonly runs: EmitterRun[] = [];
  private readonly crowds = new Map<ParticleDef | EmitterDef, number>();
  private readonly effectorRuns: EffectorRun[] = [];
  private readonly particles: Particle[] = [];
  private readonly tracks: Track[];
  private stopped = false;
  private closing = Infinity; // The frame at which it stops.
  private stoppedAt = 0;

  constructor(readonly def: EffectDef, private readonly anchor: Anchor) {
    this.tracks = def.starts.flatMap((s) => (def.timelines[s.timeline] ? [{ id: s.id, start: s.start, timeline: def.timelines[s.timeline], begun: new Set<string>() }] : []));
  }

  fire(n: number): void {
    const t = this.def.triggers[n], timeline = t && this.def.timelines[t.timeline];
    if (timeline) this.tracks.push({ id: -1 - n, start: this.frame + t.start, timeline, begun: new Set() });
  }

  private order(clip: Clip, by: Track): void {
    if (clip.kind === 'KILL') {
      const [frames, ...ids] = clip.values;
      for (const t of this.tracks) if (t !== by && !t.killed && t.start <= by.start && ids.includes(t.id)) t.killed = { at: this.frame, frames };
    } else if (clip.kind === 'TRG') this.fire(clip.values[0]);
    else if (clip.kind === 'ULLP') for (const pt of this.particles) pt.loose = true;
    else if (clip.kind === 'END') this.stop();
  }

  get ended(): boolean { return this.stopped; }
  // UNVERIFIED: a timeline that is ended fades what it made as a whole.
  private left(track: Track | undefined): number { return track?.killed ? Math.max(0, 1 - (this.frame - track.killed.at) / Math.max(1, track.killed.frames)) : 1; }

  stop(): void { if (!this.stopped) { this.stopped = true; this.stoppedAt = this.frame; } }
  // A body's own effect ends by its first trigger, as all 41 that have one order there: most end their timelines over
  // 5 to 20 frames. UNVERIFIED: that the client fires it.
  leave(): void {
    const clips = this.def.timelines[this.def.triggers[0]?.timeline]?.clips.filter((c) => c.kind === 'KILL') ?? [];
    if (!clips.length) { this.stop(); return; }
    this.fire(0);
    this.closing = Math.min(this.closing, this.frame + Math.max(...clips.map((c) => c.values[0])) + 1);
  }
  // A telegraph whose cast is over fades as a whole, arrows included; anything else lets its particles finish.
  private get leaving(): number { return this.stopped && this.def.omen ? Math.max(0, 1 - (this.frame - this.stoppedAt) / OMEN_FADE) : 1; }
  get finished(): boolean { return this.stopped && this.particles.length === 0; }
  // Seconds played; a one-shot ends once every timeline has started and run out.
  get age(): number { return this.frame / FPS; }
  get idle(): boolean {
    return this.tracks.every((t) => t.killed || this.frame >= t.start) && this.runs.length > 0 && this.runs.every((r) => r.done) && this.particles.length === 0 && this.effectorRuns.length === 0;
  }
  // Something with no end of its own (an endless emitter or particle) that only stop() ends.
  get endless(): boolean { return this.runs.some((r) => !r.done && (r.life < 0 || held(r.def))) || this.particles.some((p) => p.life < 0 || !p.loose); }

  private lastStep = 0;
  private readonly ownerScale = new THREE.Vector3(1, 1, 1);
  private readonly ownerMatrix = new THREE.Matrix4();
  private readonly ownerTurn = new THREE.Quaternion();

  update(dt: number, camera: THREE.Camera): void {
    const step = dt * FPS;
    this.lastStep = step;
    this.frame += step;
    const origin = this.anchor.position(new THREE.Vector3());
    const ownerMatrix = this.ownerMatrix.compose(origin, this.anchor.orientation ?? new THREE.Quaternion().setFromAxisAngle(UP, this.anchor.rotation()), this.anchor.scale ?? ONE)
      .multiply(this.def.revised);
    ownerMatrix.decompose(v9, this.ownerTurn, this.ownerScale);
    if (this.frame >= this.closing) this.stop();
    if (!this.stopped) this.startTimelines();

    for (const run of this.runs) {
      if (run.track?.killed) this.end(run);
      // Over, it still carries what lives on: P4 Eyes' orbs grow long after their emitters' 60 frames.
      if (run.done && (!run.carries || this.anchor.gone?.())) continue;
      if (!run.done) run.age += step;
      // One with a life of 0 still makes its first round.
      const spent = run.life >= 0 && run.age > run.life && run.next > 0;
      if (spent && (this.stopped || !held(run.def))) {
        // What it has promised for later still comes: a release's emitter lives 10 frames and its
        // clock faces appear 18 to 28 frames in.
        // Its curves stay where they were: a scale that closes with its life would take what lives on along.
        if (!run.done && (this.stopped || !run.pending.length)) { run.age -= step; this.end(run); if (!this.stopped) this.emit(run, loopFrame(run.age, run.def.loop), 2); }
        if (run.done && !run.carries) continue;
      }
      const over = spent && !held(run.def);
      const f = loopFrame(run.age, run.def.loop);
      const p = run.def.pos.sample(f, v1), r = run.def.rot.sample(f, v2), s = run.def.scl.sample(f, v3);
      if (run.spread.pos) p.add(run.spread.pos);
      if (run.spread.rot) r.add(run.spread.rot);
      if (run.spread.scl) s.add(run.spread.scl);
      run.rotation.setFromEuler(e1.set(r.x, r.y, r.z, run.def.order));
      // three.js cannot take a matrix without extent apart and answers with full size, unturned: a slash that had
      // shrunk away flashed up once more, black.
      for (const axis of ['x', 'y', 'z'] as const) if (Math.abs(s[axis]) < MIN_SCALE) s[axis] = MIN_SCALE;
      run.matrix.compose(shifted(p, s, run.rotation, run.def.shift), run.rotation, s);
      if (run.binder?.grows) {
        run.size = this.anchor.bodyScale?.(run.binder.start.target && !!this.anchor.target) ?? 1;
        run.matrix.premultiply(m1.makeScale(run.size, run.size, run.size));
      }
      run.matrix.premultiply(run.parent ? this.parentMatrix(run.parent) : ownerMatrix);
      // UNVERIFIED: a facing emitter keeps its own rotation inside the turn toward the camera,
      // which replaces its owner's (a waymark's letter always shows its face).
      if (run.def.facing && !run.lens) {
        run.matrix.decompose(v9, q3, v10);
        if (run.def.facing === 'camera') q3.copy(camera.quaternion);
        else { camera.getWorldPosition(v11).sub(v9); q3.setFromAxisAngle(UP, Math.atan2(v11.x, v11.z)); }
        run.matrix.compose(v9, q3.multiply(run.rotation), v10);
      }
      if (run.binder?.lens) {
        run.matrix.premultiply(m1.copy(ownerMatrix).invert())
          .premultiply(m1.makeTranslation(0, 0, run.binder.lens.value(f)))
          .premultiply(m1.makeScale(LENS_SCALE, LENS_SCALE, LENS_SCALE));
      } else if (run.binder && this.binderPoint(run.binder.start, false, f, origin, v7)) {
        if (run.binder.carry && this.anchor.target && this.binderPoint(run.binder.goal, true, f, origin, v12)) v7.lerp(v12, run.binder.carry.value(f));
        run.matrix.setPosition(v8.setFromMatrixPosition(run.matrix).sub(origin).add(v7));
      }
      if (this.stopped || run.done) continue;
      // In the file's order: of equal priority, a later particle draws over an earlier one.
      if (run.pending.length) run.pending = run.pending.filter((p) => {
        if (run.age < p.at) return true;
        p.start(f);
        return false;
      });
      if (!over && run.next === 0) this.emit(run, f, 1);
      while (!over && run.age >= run.next) {
        if (!run.waits) this.emit(run, f, 0);
        const interval = run.def.interval?.value(f) ?? 0;
        if (run.waits && interval > 0) this.emit(run, f, 0);
        run.waits = interval <= 0;
        // At most one round a frame.
        run.next += Math.max(1, interval);
      }
    }

    for (let i = this.effectorRuns.length - 1; i >= 0; i--) {
      const fx = this.effectorRuns[i];
      fx.age += step;
      // A light with a loop shines on as long as its effect has anything to show: that of a meteor's circle for the
      // circle's whole stay, though its emitter is over after 43 frames.
      const stays = fx.def.kind === EffectorKind.PointLight && fx.def.loop[1] > fx.def.loop[0] && this.particles.length > 0;
      if (this.stopped || fx.run.track?.killed || (fx.age > fx.life && !stays)) this.effectorRuns.splice(i, 1);
    }

    for (let i = this.runs.length - 1; i >= 0; i--) { const { done, parent, carries } = this.runs[i]; if (done && parent && !carries) { parent.run.carries--; this.runs.splice(i, 1); } }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.age += step * pt.pace;
      if (!pt.loose) { if (this.stopped) pt.loose = true; else pt.age = loopFrame(pt.age, pt.def.loop); }
      // UNVERIFIED: a particle without a lifetime outlives its emitter and ends with the effect;
      // the arena rim's chain is emitted in the first 60 frames and stays.
      if ((pt.life >= 0 && pt.age > pt.life) || this.left(pt.emitter.track) === 0 || (this.stopped && (this.def.omen ? this.leaving === 0 : pt.life < 0))) {
        this.discard(pt); this.particles.splice(i, 1);
        this.crowds.set(pt.def, this.crowds.get(pt.def)! - 1);
        pt.emitter.alive--; pt.emitter.carries--;
        continue;
      }
      this.draw(pt, camera, origin);
    }
  }

  // Where a child emitter hangs: at its point on the parent, with the parent's scale only if its
  // item takes it (a black hole's smoke comes from a shell scaled 16 and is not itself 16 times
  // as large), and its turn on the same terms: the lasers of TOP's Wave Repeater stand upright on a ring that lies on
  // its side.
  private parentMatrix(parent: NonNullable<EmitterRun['parent']>): THREE.Matrix4 {
    m1.copy(parent.run.matrix).multiply(m2.makeTranslation(parent.at));
    if (parent.injected) m1.multiply(m2.makeRotationFromQuaternion(parent.injected));
    const turned = parent.turned || parent.run.lens;
    if (parent.scaled && turned) return m1;
    m1.decompose(v9, q3, v10);
    if (!turned) { q3.copy(this.ownerTurn); if (parent.injected) q3.multiply(parent.injected); }
    if (parent.scaled) return m1.compose(v9, q3, v10);
    return m1.compose(v9, q3, parent.run.lens ? v10.setScalar(LENS_SCALE) : v10.copy(this.ownerScale).multiplyScalar(parent.run.size));
  }

  private startTimelines(): void {
    // One that a clip fires begins in the same pass.
    for (const s of this.tracks) {
      if (s.killed || this.frame < s.start) continue;
      const tl = s.timeline;
      const local = loopFrame(this.frame - s.start, tl.loop);
      const lap = tl.loop[1] > tl.loop[0] && this.frame - s.start >= tl.loop[1] ? Math.floor((this.frame - s.start - tl.loop[0]) / (tl.loop[1] - tl.loop[0])) : 0;
      tl.items.forEach((item, i) => {
        const clip = tl.clips[item.clip];
        if (!item.enabled || (item.emitter < 0 && !clip) || local < item.start) return;
        const key = `${i}:${lap}`;
        if (s.begun.has(key)) return;
        s.begun.add(key);
        if (clip) this.order(clip, s);
        const def = this.def.emitters[item.emitter];
        if (!def) return;
        const binderIndex = item.binder >= 0 ? item.binder : tl.binder;
        const window = item.end > item.start ? item.end - item.start : -1;
        const life = def.life >= 0 ? (window >= 0 ? Math.min(def.life, window) : def.life) : window;
        const run: EmitterRun = { def, age: 0, life, track: s, next: 0, matrix: new THREE.Matrix4(), rotation: new THREE.Quaternion(), binder: this.def.binders[binderIndex] ?? null, lens: !!this.def.binders[binderIndex]?.lens, size: 1, done: false, alive: 0, carries: 0, created: new Map(), pending: [], spread: { pos: def.pos.spread(), rot: def.rot.spread(), scl: def.scl.spread() } };
        this.runs.push(run);
        this.sound(def);
        this.startEffector(run, window);
      });
    }
  }

  // Among effects of one shared group on one spot: which, and its place in the drawing order.
  stack: { on: string; turn: number } | null = null;
  heard: ((path: string, from: THREE.Vector3) => void) | null = null;
  private sound(def: EmitterDef): void { if (def.sound) this.heard?.(def.sound, this.anchor.position(new THREE.Vector3())); }

  // UNVERIFIED: an effector lasts its timeline item's window, or its own curves without one; the
  // Crystallize Time release's blur keys 90 frames on an emitter that lives 16, and the game's
  // blur holds well past half a second.
  private startEffector(run: EmitterRun, window: number): void {
    const def = this.def.effectors[run.def.effector];
    if (def) this.effectorRuns.push({ def, run, age: 0, life: window >= 0 ? window : def.end });
  }

  // The strongest radial blur this effect holds now, faded by the camera's distance from it.
  radialBlur(camera: THREE.Camera, out: RadialBlur): number {
    let best = 0;
    for (const fx of this.effectorRuns) {
      if (fx.def.kind !== EffectorKind.RadialBlur) continue;
      const d = fx.def, f = fx.age;
      placeOf(fx.run, camera, v1);
      // UNVERIFIED: the fade's base point (FaBP, camera or caster) both read as camera distance.
      const fade = 1 - THREE.MathUtils.smoothstep(camera.position.distanceTo(v1), d.fade[0], Math.max(d.fade[0] + 1e-3, d.fade[1]));
      const strength = (d.strength?.value(f) ?? 0) * fade;
      if (strength <= best) continue;
      best = strength;
      out.center.copy(v1);
      out.strength = strength;
      out.length = d.length?.value(f) ?? 0;
      out.gradation = d.gradation?.value(f) ?? 0;
      out.inner = d.inner?.value(f) ?? 0;
      out.outer = d.outer?.value(f) ?? 0;
    }
    return best;
  }

  lights(camera: THREE.Camera, out: Glow[]): void {
    for (const { def, run, age } of this.effectorRuns) {
      if (!def.color) continue;
      const c = def.color.sample(loopFrame(age, def.loop), new THREE.Vector4());
      // The colour squared, its brightness as it is (see lamps.ts).
      const [red, green, blue] = def.color.squared(loopFrame(age, def.loop), c);
      if (red + green + blue <= 0) continue;
      const at = def.offset.sample(age, new THREE.Vector3()).applyMatrix4(run.matrix);
      out.push({ at: run.lens ? at.applyMatrix4(camera.matrixWorld) : at, color: new THREE.Vector3(red, green, blue), fall: def.fall });
    }
  }

  wantsDepth(): boolean {
    return this.particles.some((p) => (p.soft?.value || GROUND.includes(p.def.kind)) && (p.object.visible || p.joined));
  }

  // Adds this effect's camera shake to `out`: full inside the inner radius, gone past the outer.
  cameraQuake(camera: THREE.Camera, out: THREE.Vector3): void {
    for (const fx of this.effectorRuns) {
      if (fx.def.kind !== EffectorKind.CameraQuake && fx.def.kind !== EffectorKind.CameraQuakeVariable) continue;
      const d = fx.def, f = fx.age;
      const dist = camera.position.distanceTo(placeOf(fx.run, camera, v1));
      const inner = d.radiusIn?.value(f) ?? 0, outer = d.radiusOut?.value(f) ?? inner;
      const reach = dist <= inner ? 1 : dist >= outer ? 0 : 1 - (dist - inner) / Math.max(1e-3, outer - inner);
      // UNVERIFIED: the position curve read as a camera offset in metres along its own axes.
      out.addScaledVector(d.offset.sample(f, v2), reach * (d.attenuation?.value(f) ?? 1));
    }
  }

  // One round: of the items made as it starts (1), at every interval (0) or as it ends (2).
  private emit(run: EmitterRun, frame: number, when: number): void {
    const count = when === 0 ? Math.max(0, Math.round(run.def.count?.count(frame) ?? 1)) : 0;
    const points = run.def.kind === 5 && run.def.model >= 0 ? this.def.emitPoints[run.def.model]?.length / 6 || 0 : 0;
    // A model emitter's items share its points: each thing made takes the next, or any of them.
    const point = (): number | undefined => {
      if (!points) return undefined;
      if (run.def.scatters) return Math.floor(Math.random() * points);
      const at = run.sent ?? 0;
      run.sent = (at + 1) % points;
      return at;
    };
    const round = (item: EmitterItem, make: (f: number, nth: number) => void): void => {
      for (let n = 1, total = when === 0 ? count : item.amount; n <= total; n++) {
        const start = (f: number): void => {
          if (Math.random() * 100 >= item.probability) return;
          const nth = run.created.get(item) ?? 0;
          run.created.set(item, nth + 1);
          make(f, nth);
        };
        // Each one delay after the one before: five flashes of 8 frames come 8 frames apart, and the black balls
        // of Kefka's charges run across the arena.
        if (when === 1 && item.delay > 0) run.pending.push({ at: run.age + item.delay * n, start }); else start(frame);
      }
    };
    for (const item of run.def.particles) {
      const def = this.def.particles[item.target];
      if (!item.enabled || item.when !== when || !def) continue;
      const drawn = !(debug.only && !debug.only.has(item.target)) && !UNDRAWN.includes(def.kind);
      round(item, (f, nth) => {
        const at = point();
        if (drawn && run.alive < run.def.most && (this.crowds.get(def) ?? 0) < MAX_PARTICLES) this.spawn(def, run, f, at, item, nth);
      });
    }
    for (const item of run.def.emitters) {
      const def = this.def.emitters[item.target];
      if (!item.enabled || item.when !== when || !def) continue;
      round(item, (f, nth) => {
        const from = point();
        if (run.alive >= run.def.most || (this.crowds.get(def) ?? 0) >= MAX_RUNS) return;
        run.alive++; run.carries++;
        this.crowds.set(def, (this.crowds.get(def) ?? 0) + 1);
        const at = from !== undefined ? new THREE.Vector3().fromArray(this.def.emitPoints[run.def.model], from * 6) : born(run, item, f, new THREE.Vector3());
        const child: EmitterRun = { def, age: 0, life: def.life, track: run.track, next: 0, matrix: new THREE.Matrix4(), rotation: new THREE.Quaternion(), binder: null, lens: run.lens, size: run.size, done: false, alive: 0, carries: 0, created: new Map(), pending: [], spread: { pos: def.pos.spread(), rot: def.rot.spread(), scl: def.scl.spread() }, parent: { run, at, scaled: item.scaled, turned: item.turned, injected: injected(item, nth, run.def.order) } };
        this.runs.push(child);
        this.sound(def);
        this.startEffector(child, -1);
      });
    }
  }

  private end(run: EmitterRun): void {
    if (run.done) return;
    run.done = true;
    if (run.parent) { this.crowds.set(run.def, this.crowds.get(run.def)! - 1); run.parent.run.alive--; }
  }

  // One of each particle, for the warmer to load and compile.
  sample(): { group: THREE.Group; dispose(): void } {
    const def = this.def.emitters[0];
    if (def) {
      const run: EmitterRun = { def, age: 0, life: 0, next: 0, matrix: new THREE.Matrix4(), rotation: new THREE.Quaternion(), binder: null, lens: false, size: 1, done: false, alive: 0, carries: 0, created: new Map(), pending: [], spread: { pos: def.pos.spread(), rot: def.rot.spread(), scl: def.scl.spread() } };
      const item: EmitterItem = { enabled: true, target: 0, probability: 100, when: 1, amount: 1, delay: 0, scaled: true, turned: true, placed: true, grounded: false, life: -1, lifeRandom: 0, inject: null, tone: false };
      for (const particle of this.def.particles) this.spawn(particle, run, 0, undefined, item);
    }
    this.group.userData.textures = this.particles.flatMap((p) => [...(p.flips ?? []), ...p.masks.map((m) => m.texture), ...(p.distort ? [p.distort.texture] : []), ...(p.palette ? [p.palette.texture] : [])]);
    const batches = this.def.particles.filter((d) => this.batches(d)).map((d) => this.batch(d, 0).mesh).filter((m) => !m.parent);
    for (const m of batches) this.group.add(m);
    return { group: this.group, dispose: () => { for (const p of this.particles) this.discard(p); for (const m of batches) m.removeFromParent(); } };
  }

  // The image stays on the GPU for the next particle that samples it.
  private discard(pt: Particle): void {
    pt.object.removeFromParent(); pt.material.dispose();
    if (pt.spriteMesh) { pt.spriteMesh.removeFromParent(); pt.spriteMesh.geometry.dispose(); pt.spriteMesh.dispose(); }
  }

  private spawn(def: ParticleDef, run: EmitterRun, frame: number, point: number | undefined, item: EmitterItem, nth = 0): void {
    // One that names no model has nothing to draw.
    if (def.bare) return;
    const origin = born(run, item, frame, new THREE.Vector3());
    if (point !== undefined) origin.fromArray(this.def.emitPoints[run.def.model], point * 6);
    else if (run.def.kind === 5 && run.def.model >= 0) {
      const v = this.def.modelVertices[run.def.model];
      if (v?.length) { const i = Math.floor(Math.random() * (v.length / 3)) * 3; origin.set(v[i], v[i + 1], v[i + 2]); }
    }
    const { object, material, masks, flips, distort, palette, soft } = this.look(def);
    object.matrixAutoUpdate = false;
    const group = run.lens ? this.lens : this.group;
    group.add(object);
    // A particle without an end keeps to that: the ice on Sanctity of the Ward's floor lies until its object goes.
    const given = item.life >= 0 && def.life >= 0 ? item.life + item.lifeRandom * Math.random() : -1, stretched = given > 0 && def.life > 0;
    const life = stretched ? def.life : given >= 0 ? given : def.life >= 0 ? def.life + def.lifeRandom * Math.random() : -1;
    let spriteMesh: THREE.InstancedMesh | undefined;
    if (def.simple) {
      const geometry = (def.flat ? flat : quad).clone();
      const alpha = new THREE.InstancedBufferAttribute(new Float32Array(def.simple.count), 1);
      alpha.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('spriteAlpha', alpha);
      const cell = new THREE.InstancedBufferAttribute(new Float32Array(def.simple.count * 2), 2);
      cell.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('spriteCell', cell);
      spriteMesh = new THREE.InstancedMesh(geometry, material, def.simple.count);
      spriteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      spriteMesh.setColorAt(0, col.setRGB(1, 1, 1));
      spriteMesh.count = 0;
      spriteMesh.frustumCulled = false;
      spriteMesh.renderOrder = def.priority;
      withSprites(material, def.simple.cells);
      group.add(spriteMesh);
    }
    this.crowds.set(def, (this.crowds.get(def) ?? 0) + 1);
    run.alive++; run.carries++;
    this.particles.push({ def, flips, flip: def.flips?.random ? Math.floor(Math.random() * def.flips.list.length) : 0, age: 0, life, pace: stretched ? def.life / given : 1, loose: !holds(def, life), origin, onPoint: point !== undefined, listed: this.def.emitters.indexOf(run.def) * 256 + run.def.particles.indexOf(item), emitter: run, object, material, masks, sprites: def.simple ? [] : undefined, spriteMesh, nextSprite: 0, released: 0, scaled: item.scaled, turned: item.turned, injected: injected(item, nth, run.def.order), placed: item.placed, grounded: item.grounded && !run.lens && !def.billboard && !def.axisY, tone: item.tone, soft, distort, palette, joined: false, spread: { pos: def.pos.spread(), rot: def.rot.spread(), scl: def.scl.spread(), uv: def.uvSets.map((u) => ({ scale: u.scale.spread(), scroll: u.scroll.spread(), turn: u.turn?.() ?? 0 })) }, middle: new THREE.Vector3(), reach: 0, seen: null });
  }

  // A particle's mesh and shader.
  private look(def: ParticleDef) {
    const map = this.def.texture(def.texture);
    if (map) { map.wrapS = def.wrap[0]; map.wrapT = def.wrap[1]; }
    const flips = map && def.flips ? def.flips.list.map((n) => this.def.texture(n) ?? map) : null;
    for (const t of flips ?? []) { t.wrapS = def.wrap[0]; t.wrapT = def.wrap[1]; }
    const masks = def.masks.map((m) => ({ def: m, texture: this.def.texture(m.texture) }))
      .filter((m): m is { def: MaskDef; texture: THREE.Texture } => !!m.texture);
    for (const m of masks) { m.texture.wrapS = m.def.wrap[0]; m.texture.wrapT = m.def.wrap[1]; }
    const bend = def.distort && this.def.texture(def.distort.texture);
    const distort = bend ? { texture: bend, power: { value: 0 } } : null;
    if (bend) { bend.wrapS = def.distort!.wrap[0]; bend.wrapT = def.distort!.wrap[1]; }
    const ramp = def.palette && this.def.texture(def.palette.texture);
    const palette = ramp ? { texture: ramp, offset: { value: 0 } } : null;
    if (ramp) ramp.wrapS = ramp.wrapT = def.palette!.wrap;
    const material = new THREE.MeshBasicMaterial({
      // UNVERIFIED: that a pixel with no opacity leaves the depth alone.
      map, transparent: true, depthWrite: def.depthWrite, alphaTest: def.depthWrite ? 1e-3 : 0, depthTest: def.depthTest,
      side: def.kind === Kind.Model || def.kind === Kind.LightModel || ([Kind.Disc, Kind.Quad].includes(def.kind) && !def.billboard && !def.axisY) ? def.side : THREE.DoubleSide, fog: false,
      // As the game draws it: three.js would draw a see-through double-sided shape twice, back
      // faces first, and look its shader up again both times.
      forceSinglePass: true,
      vertexColors: def.kind === Kind.Model || def.kind === Kind.LightModel || def.kind === Kind.Disc || !!def.strip,
    });
    setBlend(material, def.drawMode);
    const object = this.makeObject(def, material);
    patchMap(material, def, !!map, masks, distort, palette, (object as THREE.Mesh).geometry);
    if (def.fresnel && (object as THREE.Mesh).geometry?.getAttribute('normal')) withFresnel(material, def.fresnel);
    const soft = def.soft && !def.simple && (PLANAR.includes(def.kind) || def.kind === Kind.Model || def.kind === Kind.LightModel) ? { value: 0 } : null;
    if (soft) withSoftFade(material, soft, this.def.softRange);
    if (GROUND.includes(def.kind)) withGround(material);
    if (def.drawMode === DrawMode.Reverse) object.onAfterRender = clearNegatives;
    object.renderOrder = def.priority; // Higher draw priority draws later, over the rest.
    return { object, material, masks, flips, distort, palette, soft };
  }

  // Whether particles of a kind can be drawn as one batch.
  batches(def: ParticleDef): boolean {
    return def.joins ??= !def.simple && !def.flips && !def.palette && def.drawMode !== DrawMode.Reverse && !STRIPS.includes(def.kind) && !(def.ring?.width && def.ring.width.keys.length > 1)
      && fitsBatch((def.texture >= 0 ? 1 : 0) + def.masks.length + (def.distort ? 1 : 0), layoutsOf(def, this.def.models[def.model]).filter((l) => l !== 'uv').length + (def.fresnel ? 1 : 0));
  }

  // The kind's nth batch: more than one when other particles have to be drawn in between.
  batch(def: ParticleDef, n: number): ParticleBatch {
    if (def.batches[n]) return def.batches[n];
    const { object, material, masks, distort } = this.look(def);
    material.userData.normals = !!def.fresnel;
    return def.batches[n] = new ParticleBatch((object as THREE.Mesh).geometry, material,
      [...(material.map ? [['vMapUv', def.uvSet] as const] : []), ...masks.map((m, i) => [`vMask${i}Uv`, m.def.uvSet] as const), ...(distort ? [['vBendUv', def.distort!.uvSet] as const] : [])]
        .map(([name, set]) => ({ name, layout: layoutOf(set, (object as THREE.Mesh).geometry) })));
  }

  // Lists the particles showing now, with where the camera sees each.
  see(view: THREE.Matrix4, out: Drawn[]): void {
    for (const pt of this.particles) {
      pt.joined = false;
      pt.object.matrixWorldAutoUpdate = true;
      const o = (pt.spriteMesh ?? pt.object) as THREE.Mesh;
      if (!o.visible) continue;
      if (pt.sprites) v1.copy(pt.middle);
      else {
        const g = o.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        o.updateMatrix();
        v1.copy(g.boundingSphere!.center).applyMatrix4(o.matrix);
        pt.reach = g.boundingSphere!.radius * Math.max(Math.abs(o.scale.x), Math.abs(o.scale.y), Math.abs(o.scale.z));
      }
      if (!pt.emitter.lens) v1.applyMatrix4(view);
      const seen = pt.seen ??= { order: pt.def.priority, depth: 0, x: 0, y: 0, reach: 0, mode: pt.def.drawMode, batch: -1, made: 0, above: GROUND.includes(pt.def.kind) ? 0 : 1, particle: pt, effect: this };
      const depth = seen.depth = -v1.z, near = depth - pt.reach;
      seen.batch = -1;
      seen.x = v1.x / depth; seen.y = v1.y / depth;
      // Wide of the sphere's true outline; one that reaches the camera covers everything.
      seen.reach = near > 0.1 ? pt.reach / near * (1 + Math.hypot(seen.x, seen.y)) : Infinity;
      out.push(seen);
    }
  }

  private makeObject(def: ParticleDef, material: THREE.MeshBasicMaterial): THREE.Object3D {
    switch (def.kind) {
      case Kind.Model: case Kind.LightModel: {
        const g = this.def.models[def.model];
        return new THREE.Mesh(g ?? quad, material);
      }
      case Kind.Decal: return new THREE.Mesh(decal, material);
      case Kind.Windmill: return new THREE.Mesh(windmill, material);
      case Kind.Disc: return new THREE.Mesh(def.disc ? discGeometry(def.disc) : wholeDisk, material);
      case Kind.DecalRing: return new THREE.Mesh(def.ring ? ringGeometry(def.ring.width?.value(0) ?? 0.5, def.ring.fan) : wholeDisk, material);
      case Kind.Polyline: case Kind.Laser: return new THREE.Mesh(strip(), material);
      // A quad stands upright until rotated: a waymark's letter floats upright, turning about Y.
      default: return new THREE.Mesh(quad, material);
    }
  }

  private draw(pt: Particle, camera: THREE.Camera, ownerPos: THREE.Vector3): void {
    const def = pt.def;
    const f = holds(def, pt.life) ? pt.age : loopFrame(pt.age, def.loop);
    const color = def.color.sample(f, c1);
    // A moving wall fades out by its emitter's colour.
    if (pt.emitter.def.color) {
      const tone = pt.emitter.def.color.sample(loopFrame(pt.emitter.age, pt.emitter.def.loop), c3);
      // UNVERIFIED for the others: they keep their own colour but fade with the emitter, or Graven Image's sky turns olive.
      if (pt.tone) color.multiply(tone); else color.w *= tone.w;
    }
    pt.material.color.setRGB(color.x, color.y, color.z).multiply(this.def.tint);
    lightParticle(pt.material.color, def);
    pt.material.opacity = Math.max(0, color.w) * this.leaving * this.left(pt.emitter.track);
    const uv = def.uvSets[def.uvSet];
    if (pt.flips) pt.material.map = pt.flips[Math.min(pt.flips.length - 1, Math.max(0, Math.floor((def.flips!.at?.value(f) ?? 0) + pt.flip)))];
    if (pt.material.map && uv) placeTexture(pt.material.map, uv, f, pt.spread.uv[def.uvSet]);
    for (const m of pt.masks) {
      const maskUv = def.uvSets[m.def.uvSet];
      if (maskUv) { placeTexture(m.texture, maskUv, f, pt.spread.uv[m.def.uvSet]); m.texture.updateMatrix(); }
    }
    if (pt.distort) {
      const bendUv = def.uvSets[def.distort!.uvSet];
      if (bendUv) { placeTexture(pt.distort.texture, bendUv, f, pt.spread.uv[def.distort!.uvSet]); pt.distort.texture.updateMatrix(); }
      pt.distort.power.value = (def.distort!.power?.value(f) ?? 0);
    }
    if (pt.palette) pt.palette.offset.value = def.palette!.offset?.value(f) ?? 0;
    const local = def.pos.sample(f, v1);
    const scale = def.scl.sample(f, v3);
    const rot = def.rot.sample(f, v2);
    if (pt.spread.pos) local.add(pt.spread.pos);
    if (pt.spread.scl) scale.add(pt.spread.scl);
    if (pt.spread.rot) rot.add(pt.spread.rot);
    if (def.shift) shifted(local, scale, q1.setFromEuler(e1.set(rot.x, rot.y, rot.z, def.order)), def.shift);
    if (pt.injected) local.applyQuaternion(pt.injected);
    local.add(pt.origin);
    const o = pt.object;
    // Whatever the blend mode, nothing shows at zero opacity.
    o.visible = pt.material.opacity > 0;
    if (!o.visible && !pt.sprites) return;
    if (def.kind === Kind.Polyline || def.kind === Kind.Laser) {
      this.drawStrip(pt, f, camera, ownerPos);
      return;
    }
    const world = v4.copy(local).applyMatrix4(pt.placed || pt.emitter.lens ? pt.emitter.matrix : this.ownerMatrix);
    if (pt.grounded) world.y += this.ownerMatrix.elements[13] - pt.emitter.matrix.elements[13];
    pt.emitter.matrix.decompose(v5, q2, v6);
    if (!pt.scaled && !pt.emitter.lens) v6.copy(this.ownerScale).multiplyScalar(pt.placed ? pt.emitter.size : 1);
    if (pt.sprites) { this.drawSimple(pt, world, camera, scale); return; }
    o.position.copy(world);
    const facing = pt.emitter.lens ? UPRIGHT : camera.quaternion;
    if (def.kind === Kind.Powder) {
      o.quaternion.copy(facing);
      o.rotateZ(rot.z + (pt.injected ? e1.setFromQuaternion(pt.injected, 'YXZ').z : 0));
    } else if (def.billboard) {
      // A camera-facing particle ignores its emitter's rotation: the Quicken clock's emitter turns
      // 90° about X, and with it the clock face lay flat instead of facing the camera.
      // A model shows its +Z side, the front of nearly all of them: the clock hands over a player turn
      // clockwise, and the release's ribbon passes close by the camera, as in the game.
      o.quaternion.copy(facing);
      if (pt.injected) o.quaternion.multiply(pt.injected);
      o.quaternion.multiply(q1.setFromEuler(e1.set(rot.x, rot.y, rot.z, def.order)));
    } else {
      o.quaternion.copy(pt.turned || pt.emitter.lens ? q2 : this.ownerTurn);
      // UNVERIFIED: on a model's emit points these face the emitter's centre instead of the camera
      // (the arena rim's shurikens show their face to the middle of the arena, wherever you stand).
      if (def.axisY && pt.onPoint) {
        if (pt.origin.x || pt.origin.z) o.quaternion.multiply(q1.setFromAxisAngle(UP, Math.atan2(pt.origin.x, pt.origin.z)));
      } else if (def.axisY) {
        // In place of its emitter's turn, not on top of it: over a player looking sideways the tank buster's arrow
        // stood edge-on. What tilt the emitter gives it stays.
        const { y, w } = o.quaternion;
        if (y || w) o.quaternion.premultiply(q1.set(0, y, 0, w).normalize().invert());
        camera.getWorldPosition(v8).sub(world);
        o.quaternion.premultiply(q1.setFromAxisAngle(UP, Math.atan2(v8.x, v8.z)));
      }
      q3.copy(o.quaternion);
      if (pt.injected) o.quaternion.multiply(pt.injected);
      o.quaternion.multiply(q1.setFromEuler(e1.set(rot.x, rot.y, rot.z, def.order)));
      if (def.tree) {
        camera.getWorldPosition(v8).sub(world).applyQuaternion(q1.copy(o.quaternion).invert());
        o.quaternion.multiply(q1.setFromAxisAngle(UP, Math.atan2(v8.x, v8.z)));
      }
      if (def.base && !pt.emitter.lens) {
        o.quaternion.multiply(def.base);
        // The scale's axes are the particle's, not the quad's: one lying flat is X wide and Z deep.
        if (def.base === QUAD_BASE[0]) scale.set(scale.z, scale.y, scale.x); else if (def.base === QUAD_BASE[1]) scale.set(scale.x, scale.z, scale.y);
      }
      along(v6, q1.copy(q3).invert().multiply(o.quaternion));
    }
    if (def.kind === Kind.DecalRing) {
      o.scale.set(scale.x, scale.y, scale.x);
      if (def.ring?.width && def.ring.width.keys.length > 1) (o as THREE.Mesh).geometry = ringGeometry(def.ring.width.value(f), def.ring.fan);
    }
    // A unit quad spans 1 m: a waymark letter stands about 1.6 m tall in game.
    else o.scale.copy(scale);
    o.scale.multiply(v6);
    if (pt.soft) pt.soft.value = standsOff(o as THREE.Mesh) ? 1 : 0;
  }

  private drawSimple(pt: Particle, world: THREE.Vector3, camera: THREE.Camera, scale: THREE.Vector3): void {
    const sd = pt.def.simple!, sprites = pt.sprites!, mesh = pt.spriteMesh!;
    pt.object.visible = false;
    const step = this.lastStep;
    // An emitter's scale spreads where its sprites are born; their size and speed are their own unless the file says so.
    const own = pt.emitter.lens ? v6 : v7.copy(this.ownerScale).multiplyScalar(pt.placed ? pt.emitter.size : 1);
    const points = this.def.emitPoints[sd.from], known = points ? points.length / 6 : 0;
    while (!this.stopped && pt.age / pt.pace >= pt.nextSprite) {
      for (let i = 0; i < sd.perInterval && sprites.length < sd.count && (sd.endless || pt.released < sd.count); i++) {
        const at = known ? pt.released % known * 6 : -1;
        pt.released++;
        const pos = new THREE.Vector3((Math.random() * 2 - 1) * sd.area.x, (Math.random() * 2 - 1) * sd.area.y, (Math.random() * 2 - 1) * sd.area.z);
        if (at >= 0) pos.add(v9.fromArray(points, at));
        pos.multiply(scale).multiply(v6).applyQuaternion(q2).add(world);
        const dir = sd.scatter || (sd.outward && at < 0) ? new THREE.Vector3().randomDirection() : (sd.outward ? new THREE.Vector3().fromArray(points, at + 3).normalize() : new THREE.Vector3(0, 1, 0)).applyQuaternion(q2);
        const vel = dir.multiplyScalar((sd.vmin + Math.random() * (sd.vmax - sd.vmin)) * own.y);
        const [low, high, short, tall] = sd.scaleRandom, wide = low + Math.random() * (high - low);
        if (sd.bound) pos.sub(world);
        sprites.push({
          pos, vel, age: 0, size: [wide, sd.linked ? wide : short + Math.random() * (tall - short)],
          roll: sd.roll + (Math.random() * 2 - 1) * sd.rollRandom, turn: sd.rollSpeed + (Math.random() * 2 - 1) * sd.rollSpeedRandom,
          cell: Math.floor(Math.random() * Math.max(1, sd.cellRandom)),
        });
      }
      pt.nextSprite += sd.interval > 0 ? sd.interval + Math.random() * sd.intervalRandom : Infinity;
    }
    const alpha = mesh.geometry.getAttribute('spriteAlpha') as THREE.InstancedBufferAttribute;
    const cells = mesh.geometry.getAttribute('spriteCell') as THREE.InstancedBufferAttribute;
    const [across, down] = sd.cells;
    const facing = pt.def.flat ? q2 : pt.emitter.lens ? UPRIGHT : camera.quaternion;
    const size = sd.byParent ? v12.copy(v6).multiply(scale) : own;
    let n = 0;
    pt.middle.copy(world);
    pt.reach = 0;
    for (let i = 0; i < sprites.length; i++) {
      const sp = sprites[i];
      sp.age += step;
      if (sd.life >= 0 && sp.age > sd.life) continue;
      sp.vel.addScaledVector(sd.gravity, step * own.y);
      sp.vel.set(sp.vel.x * sd.drag.x ** step, sp.vel.y * sd.drag.y ** step, sp.vel.z * sd.drag.z ** step);
      sp.roll += sp.turn * step;
      sp.pos.addScaledVector(sp.vel, step);
      const t = sd.life > 0 ? Math.min(1, sp.age / sd.life) ** sd.scaleCurve : 0;
      const c = simpleColor(sd, sp.age, c2);
      // A scale is the sprite's distance from its middle to its edge, so the usual pivot of 1 hangs it by that edge
      // and a square waymark's rising squares are as wide as the one on the ground. A quad particle's is its whole
      // width.
      const sx = (sd.scaleStart[0] + (sd.scaleEnd[0] - sd.scaleStart[0]) * t) * size.x * sp.size[0];
      const sy = (sd.scaleStart[1] + (sd.scaleEnd[1] - sd.scaleStart[1]) * t) * size.y * sp.size[1];
      v9.set(2 * sx, pt.def.flat ? 1 : 2 * sy, pt.def.flat ? 2 * sy : 1);
      q3.copy(facing).multiply(q1.setFromAxisAngle(pt.def.flat ? UP : FORWARD, sp.roll));
      v10.set(sd.pivot[0] * sx, pt.def.flat ? 0 : sd.pivot[1] * sy, pt.def.flat ? -sd.pivot[1] * sy : 0).applyQuaternion(q3).add(sp.pos);
      if (sd.bound) v10.add(world);
      m1.compose(v10, q3, v9);
      pt.reach = Math.max(pt.reach, v10.distanceTo(pt.middle) + Math.hypot(sx, sy));
      mesh.setMatrixAt(n, m1);
      mesh.setColorAt(n, col.setRGB(c.x, c.y, c.z));
      alpha.setX(n, c.w);
      const cell = (sp.cell + (sd.cellInterval > 0 ? Math.floor(sp.age / sd.cellInterval) : 0)) % (across * down);
      cells.setXY(n, (cell % across) / across, 1 - (Math.floor(cell / across) + 1) / down);
      sprites[n++] = sp;
    }
    sprites.length = n;
    mesh.count = n;
    mesh.visible = n > 0 && pt.material.opacity > 0;
    if (!mesh.visible) return;
    for (const a of [mesh.instanceMatrix, mesh.instanceColor, alpha, cells]) {
      if (!a) continue;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  // Without a binder a strip runs from the owner to the target.
  private binderPoint(point: BinderPoint | null, fallbackTarget: boolean, f: number, ownerPos: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 | null {
    // An effect with no target (a status loop) binds its target points to its owner.
    const onTarget = (point ? point.target : fallbackTarget) && !!this.anchor.target;
    if (onTarget) { if (!(point?.bound && this.anchor.targetNow ? this.anchor.targetNow(out) : this.anchor.target!(out))) return null; } else out.copy(ownerPos);
    if (!point) return out;
    if (point.point !== null && this.anchor.bindPoint?.(point.point, onTarget, v6)) out.add(v6);
    else if (point.body) out.y += 2 * point.body * (this.anchor.bodyHeight?.(onTarget) ?? 0);
    // In its owner's directions, not the world's: Kefka's flames ran south whichever way he charged.
    return out.add(point.offset.sample(f, v6).applyQuaternion(this.ownerTurn));
  }

  // Tethers, beams and lines: a camera-facing ribbon.
  private drawStrip(pt: Particle, f: number, camera: THREE.Camera, ownerPos: THREE.Vector3): void {
    const { emitter, def: { strip: d } } = pt, { binder } = emitter;
    if (!d) return;
    const start = v4, goal = v5;
    if (d.tether) {
      if (!this.binderPoint(binder?.start ?? null, false, f, ownerPos, start) || !this.binderPoint(binder?.goal ?? null, true, f, ownerPos, goal)) { pt.object.visible = false; return; }
      // The emitter's own place shifts the end it starts from: the black holes' tethers leave a metre above the ground.
      start.add(emitter.def.pos.sample(loopFrame(emitter.age, emitter.def.loop), v6).multiply(this.ownerScale).applyQuaternion(this.ownerTurn));
    } else {
      const rot = pt.def.rot.sample(f, v2), scale = pt.def.scl.sample(f, v3);
      if (pt.spread.rot) rot.add(pt.spread.rot);
      start.copy(v1).applyMatrix4(pt.placed ? pt.emitter.matrix : this.ownerMatrix);
      pt.emitter.matrix.decompose(v5, q2, v6);
      if (!pt.scaled) v6.copy(this.ownerScale).multiplyScalar(pt.placed ? pt.emitter.size : 1);
      goal.copy(d.axis).multiplyScalar(d.length?.value(f) ?? 1).multiply(scale)
        .applyEuler(e1.set(rot.x, rot.y, rot.z, pt.def.order)).applyQuaternion(pt.injected ?? UPRIGHT).multiply(v6).applyQuaternion(pt.turned ? q2 : this.ownerTurn).add(start);
    }
    const path = d.trail ? pt.trail ??= [] : null;
    if (path) {
      path.unshift(start.clone());
      path.length = Math.min(path.length, Math.max(2, Math.ceil(d.trail / Math.max(0.01, this.lastStep))));
    }
    const long = path ? Math.min(d.length?.value(f) ?? Infinity, path.slice(1).reduce((sum, p, i) => sum + p.distanceTo(path[i]), 0)) : 0;
    if (path && long < 1e-3) { pt.object.visible = false; return; }
    pt.object.visible = true;
    const width = (d.width?.value(f) ?? 1) * d.half; // From its middle to either edge.
    const shares = d.shares.map((c) => c?.value(f) ?? 1);
    const mesh = pt.object as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute, color = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const dir = v6.subVectors(goal, start), side = v1;
    if (!path) side.crossVectors(dir, v2.subVectors(camera.position, start)).normalize().multiplyScalar(width);
    let leg = 0, passed = 0;
    const inner = d.colors.map((c, i) => c?.sample(f, STRIP_COLORS[i]) ?? STRIP_COLORS[i].set(1, 1, 1, 1));
    const outer = d.edges?.map((c, i) => c?.sample(f, STRIP_COLORS[i + 3]) ?? STRIP_COLORS[i + 3].set(1, 1, 1, 1)) ?? inner;
    const slope = (1 - d.middle) / 2;
    for (let i = 0; i < STRIP_ROWS; i++) {
      const t = i / (STRIP_ROWS - 1), late = t > 0.5;
      const toMiddle = slope > 0 ? Math.min(1, (late ? 1 - t : t) / slope) : 1, end = late ? 2 : 0;
      const p = v3.copy(start);
      if (path) {
        while (leg < path.length - 2 && passed + path[leg].distanceTo(path[leg + 1]) < t * long) passed += path[leg].distanceTo(path[leg + 1]), leg++;
        dir.subVectors(path[leg + 1], path[leg]);
        p.copy(path[leg]).addScaledVector(dir, Math.min(1, (t * long - passed) / Math.max(1e-6, dir.length())));
        if (dir.lengthSq() > 1e-9) side.crossVectors(dir, v2.subVectors(camera.position, p)).normalize().multiplyScalar(width);
      } else p.addScaledVector(dir, t);
      const w = shares[end] + (shares[1] - shares[end]) * toMiddle;
      for (let k = 0; k < 3; k++) {
        const at = i * 3 + k, out = (k - 1) * w, set = k === 1 ? inner : outer;
        pos.setXYZ(at, p.x + side.x * out, p.y + side.y * out, p.z + side.z * out);
        const c = c4.copy(set[end]).lerp(set[1], toMiddle);
        color.setXYZW(at, c.x, c.y, c.z, c.w);
      }
    }
    pos.needsUpdate = color.needsUpdate = true;
    if (d.tether) {
      // The game's V is 0 at the start and falls toward the goal (1 and up in three.js), or a black hole's tether has
      // no orange band: its texture is stretched tenfold, and is clear at the other side of its middle.
      // UNVERIFIED: which end holds the 0.
      const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute, end = 1 + dir.length() / Math.max(1e-3, d.length?.value(f) ?? TETHER_LENGTH);
      if (Math.abs(uv.getY(uv.count - 1) - end) > 1e-4) { for (let i = 0; i < uv.count; i++) uv.setY(i, THREE.MathUtils.lerp(1, end, Math.floor(i / 3) / (STRIP_ROWS - 1))); uv.needsUpdate = true; }
    }
    // Ribbons between the same two points must be equally far away: measured from their vertices, rounding put another
    // one on top every few frames, and a tether's pulse went on and off.
    if (path) mesh.geometry.computeBoundingSphere();
    else { const s = mesh.geometry.boundingSphere ??= new THREE.Sphere(); s.center.addVectors(start, goal).multiplyScalar(0.5); s.radius = start.distanceTo(goal) / 2 + width * Math.max(...shares); }
    mesh.position.set(0, 0, 0); mesh.quaternion.identity(); mesh.scale.set(1, 1, 1);
  }
}

const STRIP_ROWS = 17;
const TETHER_LENGTH = 32;
const STRIP_COLORS = Array.from({ length: 6 }, () => new THREE.Vector4());

// A ribbon's cross-sections, three vertices each, with U across it and V along its length.
function strip(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < STRIP_ROWS; i++) {
    for (let k = 0; k < 3; k++) uv.push(k / 2, i / (STRIP_ROWS - 1));
    if (i > 0) for (const a of [i * 3 - 3, i * 3 - 2]) idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STRIP_ROWS * 9), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(STRIP_ROWS * 12), 4));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function withFresnel(material: THREE.MeshBasicMaterial, f: FresnelDef): void {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.frPower = { value: f.power };
    shader.uniforms.frBegin = { value: new THREE.Vector4(...f.begin) };
    shader.uniforms.frEnd = { value: new THREE.Vector4(...f.end) };
    shader.vertexShader = `varying vec3 vFrNormal;\nvarying vec3 vFrView;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFrNormal = normalize(normalMatrix * normal);\nvFrView = -mvPosition.xyz;');
    shader.fragmentShader = `uniform float frPower;\nuniform vec4 frBegin;\nuniform vec4 frEnd;\nvarying vec3 vFrNormal;\nvarying vec3 vFrView;\n${shader.fragmentShader}`
      .replace('#include <alphatest_fragment>', 'float facing = abs(dot(normalize(vFrNormal), normalize(vFrView)));\ndiffuseColor *= mix(frBegin, frEnd, pow(max(facing, 1e-5), frPower));\n#include <alphatest_fragment>');
  };
  material.customProgramCacheKey = () => `${key()}|fresnel`;
}

// Gives each instanced sprite its own alpha and its cell of the texture, on top of whatever
// patchMap already does.
function withSprites(material: THREE.MeshBasicMaterial, cells: [number, number]): void {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.spriteCells = { value: new THREE.Vector2(1 / cells[0], 1 / cells[1]) };
    shader.vertexShader = `attribute float spriteAlpha;\nattribute vec2 spriteCell;\nuniform vec2 spriteCells;\nvarying float vSpriteAlpha;\n${shader.vertexShader}`
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv = (mapTransform * vec3(uv * spriteCells + spriteCell, 1.0)).xy;\n#endif')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpriteAlpha = spriteAlpha;');
    shader.fragmentShader = `varying float vSpriteAlpha;\n${shader.fragmentShader}`
      .replace('#include <alphatest_fragment>', 'diffuseColor.a *= vSpriteAlpha;\n#include <alphatest_fragment>');
  };
  material.customProgramCacheKey = () => `${key()}|sprite`;
}

// The arena's depth, drawn by the scene before the effects while a soft particle is live.
export const softDepth = { texture: { value: null as THREE.Texture | null }, size: { value: new THREE.Vector2(1, 1) }, near: { value: 0.1 }, far: { value: 1000 }, ready: { value: 0 } };
// The arena's light on smoke and debris, linear: white and none where its weather is not known.
export const effectLight = { sun: [1, 1, 1], around: [0, 0, 0] };
// A particle that takes none of either glows by itself. The others' squared colour is multiplied by the sun's, as far
// from white as its share goes, plus their share of the ambient light. UNVERIFIED: that the sun counts whole; the game
// has a strength for it that the files mostly leave out, and turns shapes away from it.
function lightParticle(color: THREE.Color, { sunlit, ambient }: ParticleDef): void {
  if (sunlit <= 0 && ambient <= 0) return;
  const { sun, around } = effectLight, light = (i: number) => Math.sqrt(1 + (sun[i] - 1) * sunlit + around[i] * ambient);
  color.setRGB(color.r * light(0), color.g * light(1), color.b * light(2));
}
// A soft particle fades over its file's own range (SPFR, metres) in front of the arena behind it.
// The depth offset (DpOf) shifts it. UNVERIFIED: that shapes lying in the floor stay whole; by the same rule a ground glow would fade away.
// The game adds the offset to the depth it writes, which over a near plane of 0.1 m (UNVERIFIED) is ten times as many metres toward the camera.
const NEARER = 10;
const PLANAR = [Kind.Powder, Kind.Windmill, Kind.Quad, Kind.Disc];
function standsOff(mesh: THREE.Mesh): boolean {
  const g = mesh.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const size = g.boundingBox!.getSize(v11).multiply(mesh.scale);
  const largest = Math.max(Math.abs(size.x), Math.abs(size.y), Math.abs(size.z));
  let height = 0;
  for (const axis of ['x', 'y', 'z'] as const) height += Math.abs(v12.set(0, 0, 0).setComponent('xyz'.indexOf(axis), size[axis]).applyQuaternion(mesh.quaternion).y);
  return height > 0.3 * largest;
}
function withSoftFade(material: THREE.MeshBasicMaterial, on: { value: number }, range: number): void {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, { softTex: softDepth.texture, softSize: softDepth.size, softNear: softDepth.near, softFar: softDepth.far, softReady: softDepth.ready, softOn: on, softRange: { value: range } });
    shader.vertexShader = `varying vec3 vSoftView;\n${shader.vertexShader}`.replace('#include <project_vertex>', '#include <project_vertex>\nvSoftView = mvPosition.xyz;');
    shader.fragmentShader = `varying vec3 vSoftView;\nuniform sampler2D softTex;\nuniform vec2 softSize;\nuniform float softNear, softFar, softReady, softOn, softRange;\n${shader.fragmentShader}`
      .replace('#include <alphatest_fragment>', `if (softReady * softOn > 0.5) {
  float sceneZ = softNear * softFar / ((softFar - softNear) * texture2D(softTex, gl_FragCoord.xy / softSize).x - softFar);
  float fragZ = softNear * softFar / ((softFar - softNear) * gl_FragCoord.z - softFar);
  float softNearness = clamp((fragZ - sceneZ) * length(vSoftView) / (-vSoftView.z * softRange), 0.0, 1.0);
  diffuseColor.a *= softNearness * softNearness;
}
#include <alphatest_fragment>`);
  };
  material.customProgramCacheKey = () => `${key()}|soft`;
}

// A decal colours the arena inside its box, as high as its Y scale: past the arena's rim, where nothing lies in
// the box, there is nothing to colour. It fades out over the last fifth of its half height (apricot_decal.shpk).
// Its depth is the floor's, 0.1 m nearer: in its own plane, at the height of most floors, the icicles' circles
// flickered as the camera moved.
const GROUND: number[] = [Kind.Decal, Kind.DecalRing];
function withGround(material: THREE.MeshBasicMaterial): void {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, { softTex: softDepth.texture, softSize: softDepth.size, softNear: softDepth.near, softFar: softDepth.far, softReady: softDepth.ready });
    shader.vertexShader = `varying vec3 vGroundView;\nflat varying vec3 vGroundUp;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', '#include <project_vertex>\nvec3 upward = modelMatrix[1].xyz;\nvGroundView = mvPosition.xyz;\nvGroundUp = mat3(viewMatrix) * upward;');
    shader.fragmentShader = `varying vec3 vGroundView;\nflat varying vec3 vGroundUp;\nuniform sampler2D softTex;\nuniform vec2 softSize;\nuniform float softNear, softFar, softReady;\n${shader.fragmentShader}`
      .replace('#include <alphatest_fragment>', `if (softReady > 0.5) {
  float sceneZ = softNear * softFar / ((softFar - softNear) * texture2D(softTex, gl_FragCoord.xy / softSize).x - softFar);
  vec3 off = vGroundView * (sceneZ / vGroundView.z - 1.0);
  float within = 0.5 - abs(dot(off, vGroundUp)) / max(dot(vGroundUp, vGroundUp), 1e-9);
  if (within < 0.0) discard;
  diffuseColor.a *= min(1.0, 5.0 * within);
  float laid = min(sceneZ + 0.1, -softNear);
  gl_FragDepth = softFar * (laid + softNear) / ((softFar - softNear) * laid);
} else gl_FragDepth = gl_FragCoord.z;
#include <alphatest_fragment>`);
  };
  material.customProgramCacheKey = () => `${key()}|ground`;
}

// UNVERIFIED: texture coordinates are scaled and turned about the texture's centre, then
// scrolled; it puts both of a circle omen's rings at its edge. The game's V runs down the texture
// and three.js's up, so V scrolls and rotation turn the other way: unflipped, a line AoE's glow
// sat on its centre line, and a round waymark's quarter-rings missed its centre.
function placeTexture(map: THREE.Texture, uv: UvSet, f: number, spread: Spread['uv'][number]): void {
  const s = uv.scale.sample(f, v1), o = uv.scroll.sample(f, v2);
  if (spread.scale) s.add(spread.scale);
  if (spread.scroll) o.add(spread.scroll);
  map.center.set(0.5, 0.5);
  map.repeat.set(s.x || 1, s.y || 1);
  map.offset.set(o.x, -o.y);
  map.rotation = (uv.rot?.value(f) ?? 0) + spread.turn;
}

// The first texture starts the colour, each further one joins it by its own colour and alpha types
// (VFXEditor's TextureCalculateColor and -Alpha), and the particle's colour multiplies the
// result. The first texture's own types have nothing before it to join, so they are not read.
// UNVERIFIED: colour type 5, unnamed there, leaves colour alone as alpha type 3 does its alpha (it
// marks pure masks: a waymark glow cut to its letter); distortion centred on mid grey, its
// power the full swing from black to white.
const COLOR_JOIN = ['c.rgb *= m.rgb;', 'c.rgb += m.rgb;', 'c.rgb = max(c.rgb - m.rgb, 0.0);', 'c.rgb = max(c.rgb, m.rgb);', 'c.rgb = min(c.rgb, m.rgb);', ''];
const ALPHA_JOIN = ['c.a *= m.a;', 'c.a = max(c.a, m.a);', 'c.a = min(c.a, m.a);', ''];

// Past a clamped picture's ends its edge at full size shows, and a pixel across an end takes its share of both.
const HELD = `vec4 held(sampler2D picture, vec2 at, vec2 ends) {
  vec2 wide = max(fwidth(at), 1e-5), part = clamp((min(at + 0.5 * wide, 1.0) - max(at - 0.5 * wide, 0.0)) / wide, 0.0, 1.0);
  part = mix(vec2(1.0), part, ends);
  return mix(textureLod(picture, at, 0.0), texture2D(picture, at), part.x * part.y);
}
`;

// The model attribute holding a UV set's coordinates.
function layoutOf(set: number, geometry: THREE.BufferGeometry | undefined): string { return geometry?.getAttribute(`layout${set}`) ? `layout${set}` : 'uv'; }
function layoutsOf(def: ParticleDef, model: THREE.BufferGeometry | undefined): string[] {
  const geometry = def.kind === Kind.Model || def.kind === Kind.LightModel ? model : undefined;
  return [...new Set([...(def.texture >= 0 ? [def.uvSet] : []), ...def.masks.map((m) => m.uvSet), ...(def.distort ? [def.distort.uvSet] : [])].map((set) => layoutOf(set, geometry)))];
}

function patchMap(material: THREE.MeshBasicMaterial, def: ParticleDef, map: boolean, masks: { def: MaskDef; texture: THREE.Texture }[], distort: Particle['distort'], palette: Particle['palette'], geometry: THREE.BufferGeometry | undefined): void {
  const layout = (set: number) => layoutOf(set, geometry);
  // The texture's luminance becomes its opacity and its colour plain white, as the game's own particle shaders
  // do it (apricot_shape.shpk, apricot_model.shpk). Keeping a hue blew up the compression noise of near-black
  // texels: green and orange blocks along a sky's smoke.
  const toAlpha = (v: string) => `${v} = vec4(vec3(1.0), dot(${v}.rgb, vec3(0.298912, 0.586611, 0.114478)));`;
  const bent = (set: number) => (distort && def.distort!.targets[set] ? ' + bend' : '');
  // A picture shrunk on its surface and clamped holds its edge all around; its small sizes have mixed the picture into that edge.
  const held = (picture: string, at: string, k: { uvSet: number; wrap: THREE.Wrapping[] }) => {
    const ends = [0, 1].map((a) => k.wrap[a] === THREE.ClampToEdgeWrapping && (def.uvSets[k.uvSet]?.scale.most(a) ?? 1) > 1 ? '1.0' : '0.0');
    return ends.includes('1.0') ? `held(${picture}, ${at}, vec2(${ends}))` : `texture2D(${picture}, ${at})`;
  };
  const body = [
    'vec4 c = vec4(1.0), m;',
    distort ? 'vec2 bend = (texture2D(bendMap, vBendUv).rg - 0.5) * vec2(1.0, -1.0) * bendPower;' : '',
    map ? `c = ${held('map', `vMapUv${bent(def.uvSet)}`, def)};` : '',
    map && def.colorToAlpha ? toAlpha('c') : '',
    map && !def.tint ? 'c.rgb = vec3(1.0);' : '', map && !def.cutout ? 'c.a = 1.0;' : '',
    palette ? 'c += paletteOffset;\nc = vec4(ramp(c.r).r, ramp(c.g).g, ramp(c.b).b, ramp(c.a).a);' : '',
    ...masks.map((k, i) => `m = ${held(`mask${i}`, `vMask${i}Uv${bent(k.def.uvSet)}`, k.def)}; ${k.def.colorToAlpha ? toAlpha('m') : ''} ${COLOR_JOIN[k.def.color] ?? ''} ${ALPHA_JOIN[k.def.alpha] ?? ''}`),
    'diffuseColor *= c;',
  ].filter(Boolean).join('\n');
  const within = def.drawMode === DrawMode.Screen || def.drawMode === DrawMode.Reverse;
  const extra = [...masks.map((k, i) => ({ map: `mask${i}`, uv: `vMask${i}Uv`, texture: k.texture, layout: layout(k.def.uvSet) })), ...(distort ? [{ map: 'bendMap', uv: 'vBendUv', texture: distort.texture, layout: layout(def.distort!.uvSet) }] : [])];
  material.onBeforeCompile = (shader) => {
    // At its full size: where a value jumps, the smaller sizes would mix the ramp's ends.
    const ramp = 'uniform sampler2D paletteMap;\nuniform float paletteOffset;\nvec4 ramp(float at) { return textureLod(paletteMap, vec2(at, 1.0 - at), 0.0); }\n';
    shader.fragmentShader = `${distort ? 'uniform float bendPower;\n' : ''}${palette ? ramp : ''}${body.includes('held(') ? HELD : ''}${shader.fragmentShader}`
      .replace('#include <map_fragment>', body)
      // The game's targets hold no opacity past 1, and a blend by one would darken what is behind. Screen and Reverse
      // multiply a colour by its opacity first and keep that within 1 (the game's particle shaders): past it, they would
      // take light away from what is already bright.
      .replace('#include <opaque_fragment>', `${within ? 'outgoingLight = clamp(outgoingLight * diffuseColor.a, 0.0, 1.0) / clamp(diffuseColor.a, 1e-4, 1.0);\n' : ''}diffuseColor.a = clamp(diffuseColor.a, 0.0, 1.0);\n#include <opaque_fragment>`)
      .replace('#include <colorspace_fragment>', '');
    if (distort) shader.uniforms.bendPower = distort.power;
    if (palette) { shader.uniforms.paletteMap = { value: palette.texture }; shader.uniforms.paletteOffset = palette.offset; }
    shader.uniforms.depthOffset = { value: def.depthOffset * NEARER };
    shader.uniforms.centerOffset = { value: def.centerOffset };
    shader.vertexShader = `uniform float depthOffset, centerOffset;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', `#include <project_vertex>
vec3 across = modelMatrix[0].xyz;
#ifdef USE_INSTANCING
across = mat3(modelMatrix) * instanceMatrix[0].xyz;
#endif
vec4 nearer = projectionMatrix * vec4(mvPosition.xy, min(mvPosition.z + depthOffset + centerOffset * length(across), -0.11), 1.0);
// Behind the camera a corner keeps its own depth, or a floor wider than the view is cut across.
if (mvPosition.z < -0.11) gl_Position.z = nearer.z / nearer.w * gl_Position.w;`);
    const own = layout(def.uvSet), used = [...new Set([map ? own : 'uv', ...extra.map((e) => e.layout)])].filter((l) => l !== 'uv');
    if (map && own !== 'uv') shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = (mapTransform * vec3(${own}, 1.0)).xy;`);
    shader.vertexShader = used.map((l) => `attribute vec2 ${l};\n`).join('') + shader.vertexShader;
    for (const e of extra) {
      shader.uniforms[e.map] = { value: e.texture };
      shader.uniforms[`${e.map}Transform`] = { value: e.texture.matrix };
      shader.fragmentShader = `uniform sampler2D ${e.map};\nvarying vec2 ${e.uv};\n${shader.fragmentShader}`;
      shader.vertexShader = `uniform mat3 ${e.map}Transform;\nvarying vec2 ${e.uv};\n${shader.vertexShader}`
        .replace('#include <uv_vertex>', `#include <uv_vertex>\n${e.uv} = (${e.map}Transform * vec3(${e.layout}, 1.0)).xy;`);
    }
  };
  material.customProgramCacheKey = () => [body, String(within), layout(def.uvSet), ...extra.map((e) => e.layout)].join('\n');
}

function wraps(t: Tree | undefined): [THREE.Wrapping, THREE.Wrapping] { return [wrapMode(num(t, 'TBUT')), wrapMode(num(t, 'TBVT'))]; }

function distortOf(t: Tree | undefined): DistortDef | null {
  if (!num(t, 'bEna') || num(t, 'TxNo', -1) < 0) return null;
  return { texture: num(t, 'TxNo'), uvSet: num(t, 'UvSN'), wrap: wraps(t), targets: ['bT1', 'bT2', 'bT3', 'bT4'].map((n) => num(t, n) !== 0), power: Curve.of(get(t, 'DPow')) };
}

function paletteOf(t: Tree | undefined): PaletteDef | null {
  if (!num(t, 'bEna') || num(t, 'TxNo', -1) < 0) return null;
  return { texture: num(t, 'TxNo'), wrap: wrapMode(num(t, 'TBT')), offset: Curve.of(get(t, 'POff')) };
}

// The format's border types are 0 repeat, 1 clamp, 2 mirror. Many telegraphs hold half a picture and mirror it.
function wrapMode(type: number): THREE.Wrapping {
  return type === 0 ? THREE.RepeatWrapping : type === 2 || type === 3 ? THREE.MirroredRepeatWrapping : THREE.ClampToEdgeWrapping;
}

// Each point is a position, a normal and a packed colour, 28 bytes.
function emitPoints(base64: string | undefined): Float32Array {
  if (!base64) return new Float32Array();
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const n = Math.floor(bytes.length / 28), out = new Float32Array(n * 6);
  for (let i = 0; i < n * 6; i++) out[i] = view.getFloat32(Math.floor(i / 6) * 28 + (i % 6) * 4, true);
  return out;
}

function simpleOf(t: Tree | undefined): SimpleDef | null {
  if (!t || num(t, 'CCnt') <= 0) return null;
  const bytes = (name: string) => { const b = get<string>(t, name); return b ? Uint8Array.from(atob(b), (c) => c.charCodeAt(0)) : new Uint8Array(); };
  const cols = bytes('Cols'), frms = bytes('Frms');
  const colors = [0, 1, 2, 3].map((i) => new THREE.Vector4(cols[i * 4] / 255, cols[i * 4 + 1] / 255, cols[i * 4 + 2] / 255, cols[i * 4 + 3] / 255));
  const frames = [0, 1, 2, 3].map((i) => frms.length >= i * 2 + 2 ? frms[i * 2] | (frms[i * 2 + 1] << 8) : 0);
  return {
    count: num(t, 'CCnt'), endless: num(t, 'bCrN') !== 0, perInterval: Math.max(1, num(t, 'CrIC', 1)), interval: num(t, 'CrI'), intervalRandom: num(t, 'CrIR'), life: num(t, 'CrIL', -1),
    area: new THREE.Vector3(num(t, 'CrAX'), num(t, 'CrAY'), num(t, 'CrAZ')), gravity: new THREE.Vector3(num(t, 'CGX'), num(t, 'CGY'), num(t, 'CGZ')),
    scatter: num(t, 'SIDT') === 1, outward: num(t, 'SIDT') === 5, from: num(t, 'SIPT') === 1 ? num(t, 'IJMN', -1) : -1,
    scaleStart: [num(t, 'SBX', 1), num(t, 'SBY', 1)], scaleEnd: [num(t, 'SEX', 1), num(t, 'SEY', 1)],
    scaleCurve: num(t, 'SC', 1), scaleRandom: [num(t, 'SRX0', 1), num(t, 'SRX1', 1), num(t, 'SRY0', 1), num(t, 'SRY1', 1)],
    linked: num(t, 'bSRL', 1) !== 0, byParent: num(t, 'bSnP') !== 0, bound: num(t, 'bBnP') !== 0,
    vmin: num(t, 'VMin'), vmax: num(t, 'VMax'),
    drag: new THREE.Vector3(num(t, 'CAX', 1), num(t, 'CAY', 1), num(t, 'CAZ', 1)),
    roll: num(t, 'RIZ'), rollSpeed: num(t, 'RAZ'), rollRandom: num(t, 'RBZ'), rollSpeedRandom: num(t, 'RVZ'),
    pivot: [num(t, 'PvtX'), num(t, 'PvtY')],
    cells: [Math.max(1, num(t, 'UvCU', 1)), Math.max(1, num(t, 'UvCV', 1))], cellRandom: num(t, 'UvNR'), cellInterval: num(t, 'UvIv'),
    colors: cols.length >= 16 ? colors : [new THREE.Vector4(1, 1, 1, 1)], frames,
  };
}

// The sprite's colour between the four keyed colours at their frames.
function simpleColor(sd: SimpleDef, age: number, out: THREE.Vector4): THREE.Vector4 {
  const c = sd.colors, f = sd.frames;
  if (c.length < 4) return out.copy(c[0]);
  if (age <= f[0]) return out.copy(c[0]);
  for (let i = 1; i < 4; i++)
    if (age <= f[i]) return out.copy(c[i - 1]).lerp(c[i], f[i] > f[i - 1] ? (age - f[i - 1]) / (f[i] - f[i - 1]) : 1);
  return out.copy(c[3]);
}

// An emitter with loop points repeats them until its effect is let go: the game's own end
// (an "unlock loop point" clip on a triggered timeline) never comes on its own, which is how a
// cast effect lasts the whole cast bar. UNVERIFIED for effects the game ends by trigger alone.
// A particle whose loop lies inside its life stays in it until it is let go, and only then plays its end: an
// icicle's circle fades in over 14 frames, waits, and fades out over 15. Such effects all carry the order to let go.
function holds(def: ParticleDef, life: number): boolean { return def.loop[1] > def.loop[0] && life > def.loop[1]; }

function held(def: EmitterDef): boolean { return def.loop[1] > def.loop[0]; }

// Where a sphere's or a cylinder's emitter sends its next particle or child, by chance or in turn.
function born(run: EmitterRun, item: EmitterItem, frame: number, out: THREE.Vector3): THREE.Vector3 {
  const def = run.def;
  const radius = def.radius?.value(frame) ?? 0;
  if (radius <= 0) return out;
  if (def.kind === 3) return out.randomDirection().multiplyScalar(radius * Math.cbrt(Math.random()));
  if (def.kind !== 4) return out;
  if (def.ring) {
    const a = (run.sent ?? 0) / def.ring * Math.PI * 2;
    run.sent = ((run.sent ?? 0) + 1) % def.ring;
    // The first stands on Z. UNVERIFIED: which way round they go, and that they start at the foot.
    return out.set(Math.sin(a) * radius, 0, Math.cos(a) * radius);
  }
  const a = Math.random() * Math.PI * 2;
  return out.set(Math.cos(a) * radius, (Math.random() - 0.5) * (def.length?.value(frame) ?? 0), Math.sin(a) * radius);
}

// Where an emitter is in the world.
function placeOf(run: EmitterRun, camera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
  out.setFromMatrixPosition(run.matrix);
  return run.lens ? out.applyMatrix4(camera.matrixWorld) : out;
}

function loopFrame(age: number, loop: [number, number]): number {
  const [a, b] = loop;
  return b > a && age > b ? a + ((age - a) % (b - a)) : age;
}

const UPRIGHT = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), FORWARD = new THREE.Vector3(0, 0, 1), ONE = new THREE.Vector3(1, 1, 1);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3(), v6 = new THREE.Vector3();
const v7 = new THREE.Vector3(), v8 = new THREE.Vector3(), v12 = new THREE.Vector3();
const v9 = new THREE.Vector3(), v10 = new THREE.Vector3(), v11 = new THREE.Vector3(), q3 = new THREE.Quaternion();
// The game names a rotation order by the order the axes apply in; three.js names its matrix
// product, the reverse. UNVERIFIED: read as applying in the named order.
const EULER_ORDERS: THREE.EulerOrder[] = ['ZYX', 'XZY', 'YXZ', 'YZX', 'ZXY', 'XYZ'];
const eulerOrder = (order: number): THREE.EulerOrder => EULER_ORDERS[order] ?? 'YXZ';
// A quad's rotation base names the axis its face points along before rotation: 0 X, 1 Y, 2 Z.
// It's applied first, so a base-X quad turned 90° about Z lies flat (the return marker's ring).
const QUAD_BASE: (THREE.Quaternion | null)[] = [
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
  null,
];
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e1 = new THREE.Euler(), c1 = new THREE.Vector4();
const c2 = new THREE.Vector4(), c3 = new THREE.Vector4(), c4 = new THREE.Vector4(), col = new THREE.Color(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();

// Loads effect files once and runs every live effect each frame.
export class VfxSystem {
  readonly group = new THREE.Group();
  // What hangs before the camera: moved with it once a frame's shake is known, or a shaking camera
  // would see past the edge of a quad meant to cover the screen.
  private readonly lens = new THREE.Group();
  private readonly defs = new Map<string, Promise<EffectDef | null>>();
  private readonly live = new Set<Effect>();
  private actions: Record<string, ActionFx> = {};
  private timelines: Record<string, TimelineFx[]> = {};
  private sounds: Record<string, { time: number; path: string }[]> = {};
  private played: { played: Record<string, string>; fades: Record<string, Fade[]>; parts?: Record<string, Part[]>; states?: Record<string, number>; warps?: number[] } = { played: {}, fades: {} };
  private readonly oneShots = new Map<Effect, number>();
  private index: { channeling: Record<string, { path: string }>; lockon: Record<string, string>; vfx: Record<string, string>; statusLoop: Record<string, string[]>; absent?: string[] } | null = null;
  private readonly base = `${import.meta.env.BASE_URL}assets/`;

  // Told of every sound an effect starts.
  heard: ((path: string, from: THREE.Vector3) => void) | null = null;

  readonly ready: Promise<unknown>; // The lists of which effects belong to what have arrived.

  constructor() {
    this.lens.matrixAutoUpdate = false;
    this.group.add(this.lens);
    this.ready = Promise.all([
    fetch(`${this.base}vfx/index.json`).then((r) => (r.ok ? r.json() : null)).then((j) => { this.index = j; }).catch(() => {}),
    fetch(`${this.base}vfx/actions.json`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) this.actions = j; }).catch(() => {}),
    fetch(`${this.base}vfx/tmb.json`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) this.timelines = j; }).catch(() => {}),
    fetch(`${this.base}vfx/sounds.json`).then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null)).then((j) => { if (j) this.sounds = j; }).catch(() => {}),
    fetch(`${this.base}vfx/played.json`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) this.played = j; }).catch(() => {}),
    ]);
  }

  action(id: number): ActionFx | null { return this.actions[id] ?? null; }

  // A timeline key's effect entries, its [SKL_ID] filled with the actor's skeleton.
  // The timeline a scenario plays by number, and how it fades its actor in or out.
  modelState(row: number): number { return this.played.states?.[row] ?? 0; }
  warpsOut(row: number): boolean { return this.played.warps?.includes(row) ?? false; }
  playedKey(id: number): string | undefined { return this.played.played[id]; }
  parts(key: string | undefined, skeleton: string | null): Part[] { return (key && this.played.parts?.[timelinePath(key, skeleton)]) || []; }
  fades(key: string, skeleton: string | null): Fade[] { return timelinePlaces(key, skeleton).flatMap((at) => this.played.fades[at] ?? []); }

  timeline(key: string | undefined, skeleton: string | null): TimelineFx[] {
    if (!key) return [];
    if (key.includes('[SKL_ID]') && !skeleton) return [];
    return timelinePlaces(key, skeleton).flatMap((at) => this.timelines[at] ?? []);
  }

  timelineSounds(key: string | undefined, skeleton: string | null): { time: number; path: string }[] {
    return key && (skeleton || !key.includes('[SKL_ID]')) ? timelinePlaces(key, skeleton).flatMap((at) => this.sounds[at] ?? []) : [];
  }

  // An effect that ends by itself: when every part has run out, or after `hold` seconds for one
  // with endless parts. UNVERIFIED: the timeline's duration read as how long it is held.
  async oneShot(path: string, anchor: Anchor, hold: number): Promise<Effect | null> {
    const e = await this.spawn(path, anchor);
    if (e) this.oneShots.set(e, hold);
    return e;
  }

  tetherPath(id: number): string | null { return this.index?.channeling[id]?.path ?? null; }
  lockonPath(id: number): string | null { return this.index?.lockon[id] ?? null; }
  groundPath(id: number): string | null { return this.index?.vfx[id] ?? null; }
  statusLoopPaths(id: number): string[] { return this.index?.statusLoop[id] ?? []; }

  private load(path: string): Promise<EffectDef | null> {
    let p = this.defs.get(path);
    // The sim has no game sheets: a head marker a scenario attaches itself carries its number for a name.
    const marker = /^vfx\/lockon\/eff\/(\d+)\.avfx$/.exec(path);
    if (!p && marker) this.defs.set(path, p = this.ready.then(() => { const named = this.lockonPath(Number(marker[1])); return named && named !== path ? this.load(named) : null; }));
    if (!p) {
      p = this.ready.then(() => (this.index?.absent?.includes(path) ? null : fetch(`${this.base}${path.replace(/\.avfx$/, '.json')}`)))
        .then((r) => (r?.ok ? r.json() : null))
        .then((tree) => (tree ? new EffectDef(tree as Tree, this.base, path.startsWith('vfx/omen/'), NUMBERS.test(path) ? NUMBER_TONE : 1) : null))
        .catch(() => null);
      this.defs.set(path, p);
    }
    return p;
  }

  // Resolves to null when the effect wasn't extracted, so callers can keep a stand-in.
  async spawn(path: string, anchor: Anchor): Promise<Effect | null> {
    const def = await this.load(path);
    if (!def) return null;
    const effect = new Effect(def, anchor);
    effect.heard = this.heard;
    this.live.add(effect);
    this.group.add(effect.group);
    this.lens.add(effect.lens);
    return effect;
  }

  remove(effect: Effect): void { effect.stop(); }
  leave(effect: Effect): void { effect.leave(); }

  // One of each of an effect's particles with its images loaded, never shown: what warming needs.
  async sample(path: string): Promise<{ group: THREE.Group; dispose(): void } | null> {
    const def = await this.load(path);
    if (!def) return null;
    await def.loadTextures();
    return new Effect(def, { position: (out) => out, rotation: () => 0 }).sample();
  }

  // The strongest radial blur of all live effects, or null.
  radialBlur(camera: THREE.Camera): RadialBlur | null {
    let best = 0;
    for (const e of this.live) {
      const s = e.radialBlur(camera, this.blurProbe);
      if (s > best) { best = s; this.blur.center.copy(this.blurProbe.center); Object.assign(this.blur, { ...this.blurProbe, center: this.blur.center }); }
    }
    return best > 0.001 ? this.blur : null;
  }
  private readonly blur: RadialBlur = { center: new THREE.Vector3(), length: 0, strength: 0, gradation: 0, inner: 0, outer: 0 };
  private readonly blurProbe: RadialBlur = { center: new THREE.Vector3(), length: 0, strength: 0, gradation: 0, inner: 0, outer: 0 };

  // Whether a live soft particle needs the arena's depth this frame.
  wantsDepth(): boolean {
    for (const e of this.live) if (e.wantsDepth()) return true;
    return false;
  }

  private readonly glowing: Glow[] = [];
  lights(camera: THREE.Camera): Glow[] {
    this.glowing.length = 0;
    for (const e of this.live) e.lights(camera, this.glowing);
    return this.glowing;
  }

  cameraQuake(camera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 0);
    for (const e of this.live) e.cameraQuake(camera, out);
    return out;
  }

  follow(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    this.lens.matrix.copy(camera.matrixWorld);
    this.lens.matrixWorldNeedsUpdate = true;
  }

  update(dt: number, camera: THREE.Camera): void {
    for (const e of this.live) {
      e.update(dt, camera);
      const hold = this.oneShots.get(e);
      if (hold !== undefined && (e.idle || (e.age > hold && e.endless) || e.age > ONE_SHOT_LIMIT)) { e.stop(); this.oneShots.delete(e); }
      if (e.finished) { this.live.delete(e); this.group.remove(e.group); this.lens.remove(e.lens); }
    }
    this.join(camera);
  }

  private readonly drawn: Drawn[] = [];
  private batches: ParticleBatch[] = [];

  // Puts everything showing in drawing order, and draws particles of a kind together wherever that
  // cannot show: a big hit has hundreds, mostly the same few on each of eight players.
  private join(camera: THREE.Camera): void {
    for (const b of this.batches) b.mesh.visible = false;
    this.batches.length = 0;
    camera.updateMatrixWorld();
    const drawn = this.drawn;
    drawn.length = 0;
    for (const e of this.live) e.see(camera.matrixWorldInverse, drawn);
    // Effect by effect, the one with the nearest particle last: priorities hold within an effect only.
    // Across effects, the Maelstrom's ring would cover the black ball that swallows the Oracle.
    // A shared group's effects on one spot count as one, in the group's order: by nearness, a tower's plain ring
    // covered the one that lights up over it. Priorities come before that order: Fulgent Blade's lanes have a
    // darkening layer of priority 0, which belongs under the glow. UNVERIFIED: that the game goes by the group's order.
    const nearest = new Map<Effect | string, number>(), whole = (e: Effect) => e.stack?.on ?? e;
    for (const d of drawn) nearest.set(whole(d.effect), Math.min(nearest.get(whole(d.effect)) ?? Infinity, d.depth));
    const nth = new Map<Effect, number>();
    for (const d of drawn) if (!nth.has(d.effect)) nth.set(d.effect, nth.size);
    const rank = new Map([...nearest].sort((a, b) => b[1] - a[1]).map(([e], i) => [e, i]));
    drawn.forEach((d, i) => { d.made = d.particle.listed * 65536 + i; });
    // A decal is part of the ground it lies on, whatever its priority: the glow round Omega's arena shows only through
    // the gaps of a darker, less important plane over it.
    const under = (d: Drawn) => (d.above ? 1 : 0);
    drawn.sort((a, b) => rank.get(whole(a.effect))! - rank.get(whole(b.effect))! || under(a) - under(b) || a.particle.def.priority - b.particle.def.priority || (a.effect.stack?.turn ?? 0) - (b.effect.stack?.turn ?? 0) || nth.get(a.effect)! - nth.get(b.effect)! || inOrder(a, b, a.effect.def.drawOrder));
    const groups: { first: number; members: Drawn[] }[] = [], open = new Map<ParticleDef, number>();
    drawn.forEach((d, i) => {
      const pt = d.particle;
      (pt.spriteMesh ?? pt.object).renderOrder = EFFECT_ORDER + i * 1e-4;
      if (pt.emitter.lens || !d.effect.batches(pt.def)) return;
      const at = open.get(pt.def);
      if (at !== undefined) {
        d.batch = at;
        if (canJoin(drawn, i, groups[at].first, commutes)) { groups[at].members.push(d); return; }
      }
      d.batch = groups.length;
      open.set(pt.def, d.batch);
      groups.push({ first: i, members: [d] });
    });
    const used = new Map<ParticleDef, number>();
    for (const { first, members } of groups) {
      if (members.length < 2) continue;
      const { effect, particle: { def } } = members[0], n = used.get(def) ?? 0;
      used.set(def, n + 1);
      const batch = effect.batch(def, n);
      if (batch.mesh.parent !== this.group) this.group.add(batch.mesh);
      batch.begin(EFFECT_ORDER + first * 1e-4);
      for (const { particle: pt } of members) {
        const map = pt.material.map;
        map?.updateMatrix();
        const textures = [...(map ? [map] : []), ...pt.masks.map((m) => m.texture), ...(pt.distort ? [pt.distort.texture] : [])];
        batch.add(pt.object.matrix, pt.material.color, pt.material.opacity, textures, pt.soft?.value ?? 0, pt.distort?.power.value ?? 0);
        pt.object.visible = pt.object.matrixWorldAutoUpdate = false;
        pt.joined = true;
      }
      batch.end();
      this.batches.push(batch);
    }
  }
}
