import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface ModelInstance { object: THREE.Object3D; clips: THREE.AnimationClip[]; }

// From Time to End, or as long as the cast, in frames.
export interface AnimFx { Time: number; End?: number | null; Path: string }
interface BnpcEntry { File: string | null; Scale: number; Type: number; Invisible?: boolean; Casts?: Record<string, string>; Skeleton?: string; Rest?: Record<number, number[]>; CastFx?: Record<string, AnimFx[]>; Vfx?: string | null; Lights?: Record<string, [number, number, number][][]> }

// The ModelStates in which a body with a surface also wears its variant's effect. UNVERIFIED: read from the flag
// only their BNpcState rows carry; recordings show neither Chaos's nor the dragon heads' effect in other states.
const WEARS_EFFECT = new Set([21, 22, 23]);
// Omega's rockets and smoke. UNVERIFIED that the state alone decides: other bodies are in it without their effect.
const FLAME_THROWER = 5, ROCKETS = '/m0110/';

// A form a status turns an actor into is a model of its own, numbered this plus its Transformation row.
export const FORM = 10_000_000;
const PLAYER_SKELETON = 'c0801';

// Battle NPC models tools/Extract wrote (assets/bnpc), keyed by BNpcBase id.
export class ModelLibrary {
  private manifest: Record<string, BnpcEntry> = {};
  private humans: Record<string, string> = {};
  private limits: Record<string, { file: string; jobs: number[]; bars: number }> = {};
  private binds: Record<string, Record<number, [bone: string, x: number, y: number, z: number]>> = {};
  private readonly loading = new Map<string, Promise<GLTF | null>>();
  private readonly loader = new GLTFLoader();

  async load(): Promise<void> {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/bnpc/manifest.json`);
      if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.manifest = await r.json();
    } catch { /* no models extracted */ }
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/humans/manifest.json`);
      if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.humans = await r.json();
    } catch { /* no humans extracted */ }
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/humans/limits.json`);
      if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.limits = await r.json();
    } catch { /* extracted before limit breaks were */ }
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/bindpoints.json`);
      if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.binds = await r.json();
    } catch { /* extracted before bind points were */ }
  }

  hasHuman(job: number): boolean { return !!this.humans[job]; }

  human(job: number): Promise<ModelInstance | null> {
    const file = this.humans[job];
    return file ? this.instanceOf(`humans/${file}`) : Promise.resolve(null);
  }

  // The limit break of a job at so many bars, where a fight that gives the party a gauge brought them along.
  limit(job: number, bars: number): number | null {
    const found = Object.entries(this.limits).find(([, l]) => l.bars === bars && l.jobs.includes(job));
    return found ? Number(found[0]) : null;
  }
  isLimit(action: number): boolean { return !!this.limits[action]; }
  // Its motions, the same for every body.
  limitClips(action: number): Promise<THREE.AnimationClip[]> {
    return this.instanceOf(`humans/${this.limits[action].file}`).then((m) => m?.clips ?? []);
  }

  // Which resident cast loop ("_sp_<x>_…") a cast of this action plays.
  castLoop(bnpcBase: number, action: number): string | null { return this.manifest[bnpcBase]?.Casts?.[action] ?? null; }

  // The effects the cast loop of this action starts.
  castFx(bnpcBase: number, action: number): AnimFx[] {
    const loop = this.castLoop(bnpcBase, action);
    return (loop && this.manifest[bnpcBase]?.CastFx?.[loop]) || [];
  }

  // The skeleton id ([SKL_ID]) the actor's action timelines resolve with.
  skeleton(bnpcBase: number): string | null { return this.manifest[bnpcBase]?.Skeleton ?? null; }

  // The bone a bind point sits on, and where from it. Every player model is extracted on one race's skeleton.
  bindPoint(bnpcBase: number | undefined, point: number): { bone: string; offset: THREE.Vector3 } | null {
    const found = this.binds[bnpcBase ? this.skeleton(bnpcBase) ?? '' : PLAYER_SKELETON]?.[point];
    return found ? { bone: found[0], offset: new THREE.Vector3(found[1], found[2], found[3]) } : null;
  }

  // Where a bind point is on one that is only an effect, and so has no bones here: its skeleton's rest pose.
  restPoint(bnpcBase: number | undefined, point: number): number[] | null { return this.manifest[bnpcBase ?? 0]?.Rest?.[point] ?? null; }

  scale(bnpcBase: number): number { return this.manifest[bnpcBase]?.Scale || 1; }

  // The model an actor shows: its own, or the form it has turned into.
  shape(bnpcBase: number | undefined, form: number | undefined): number | undefined { return form && this.manifest[FORM + form] ? FORM + form : bnpcBase; }

  has(bnpcBase: number): boolean { return !!this.manifest[bnpcBase]?.File; }

  // A person without a look of their own, which the server fills in with a player's (the projections of
  // Fate Calibration).
  copies(bnpcBase: number | undefined): boolean { const e = this.manifest[bnpcBase ?? 0]; return e?.Type === 1 && !e.File; }

  // ModelChara type 0 has no model at all: script helpers that retail never draws. Neither do those with
  // the game's invisible body, whose places the arena fills (Crystallize Time's hourglasses and crystal).
  // A model variant without a surface shows only the effect it carries.
  empty(bnpcBase: number): boolean { const e = this.manifest[bnpcBase]; return e?.Type === 0 || !!e?.Invisible || (!!e?.Vfx && !e.File); }
  // UNVERIFIED: ModelChara type 5 names no model in any of its 24 rows. One that can't be targeted is a
  // helper with nothing to draw (the great wyrm of Darklit Dragonsong); Alexander's plasma shield can be.
  nameless(bnpcBase: number | undefined): boolean { const e = this.manifest[bnpcBase ?? 0]; return e?.Type === 5 && !e.File; }
  vfx(bnpcBase: number, state = 0): string | null { const e = this.manifest[bnpcBase]; return e?.Vfx && (!e.File || WEARS_EFFECT.has(state) || (state === FLAME_THROWER && e.Vfx.includes(ROCKETS))) ? e.Vfx : null; }

  async instance(bnpcBase: number): Promise<ModelInstance | null> {
    const entry = this.manifest[bnpcBase];
    const model = entry?.File ? await this.instanceOf(`bnpc/${entry.File}`) : null;
    if (model && entry.Lights) ownGlow(model.object);
    return model;
  }

  // Sets the glow of a model's materials as its actor's animation states have it.
  light(object: THREE.Object3D, bnpcBase: number, slots: { state: number; at: number }[], clock: number): void {
    const lights = this.manifest[bnpcBase]?.Lights;
    if (!lights) return;
    const factors: [number, number, number][] = [];
    slots.forEach(({ state, at }, slot) => (lights[`${slot}_${state ? `sp${state}` : 'default'}`] ?? []).forEach((frames, i) => {
      factors[i] = frames[Math.floor(Math.max(0, clock - at) * 30) % frames.length];
    }));
    object.traverse((o) => {
      const glows = ((o as THREE.Mesh).material as THREE.Material | undefined)?.userData.glows as Glow[] | undefined;
      for (const g of glows ?? []) if (factors[g.index]) g.colour.setRGB(...factors[g.index]);
    });
  }

  private async instanceOf(file: string): Promise<ModelInstance | null> {
    let template = this.loading.get(file);
    if (!template) {
      template = this.loader.loadAsync(`${import.meta.env.BASE_URL}assets/${file}`)
        .then((gltf) => { gltf.scene.traverse(shadeCharacter); shareSkeletons(gltf.scene); showParts(gltf.scene, []); joinPieces(gltf.scene); gltf.scene.traverse(makeFadable); return gltf; })
        .catch((e) => { console.warn(`model ${file}`, e); return null; });
      this.loading.set(file, template);
    }
    const gltf = await template;
    if (!gltf) return null;
    const object = cloneSkinned(gltf.scene);
    object.traverse((o) => { o.frustumCulled = false; });
    shareSkeletons(object);
    // Hidden, bones still move but are not searched for something to draw: over a thousand of them.
    object.traverse((o) => { if ((o as THREE.Bone).isBone && !holdsMesh(o)) o.visible = false; });
    return { object, clips: gltf.animations };
  }
}

// The parts of a boss a timeline switches on (the blades Shiva kicks with), by their number.
export function showParts(object: THREE.Object3D, shown: number[]): void {
  for (const o of partsOf(object)) o.traverse((m) => { if ((m as THREE.Mesh).isMesh) m.visible = shown.includes(Number(o.name.slice(4))); });
}
// The parts a boss shows besides those of its timelines. Of the flags' two halves the upper one names the parts that the
// lower one switches on or off; a part neither names shows. UNVERIFIED: read off how the bosses look under each value.
export function shownParts(flags: number): number[] {
  return [0, 1, 2, 3].filter((n) => !(flags >> (n + 4) & 1) || flags >> n & 1).map((n) => n + 1);
}
function partsOf(object: THREE.Object3D): THREE.Object3D[] {
  return object.children.flatMap((o) => (/^part\d$/.test(o.name) ? [o] : partsOf(o)));
}

// A material's place among its model's, by the letter its name ends on, and what its glow is multiplied by.
interface Glow { index: number; colour: THREE.Color }
const placeOf = (m: THREE.Material): number => (/_([a-z])\.mtrl$/.exec(m.name)?.[1].charCodeAt(0) ?? 0) - 97;

// three.js copies a material's userData through JSON, and a joined one's holds whole materials: it wrote out every texture.
function cloneBare(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const held = m.userData;
  m.userData = {};
  try { return m.clone(); } finally { m.userData = held; }
}

// Copies of one model share their materials; one whose glow changes needs its own.
function ownGlow(object: THREE.Object3D): void {
  object.traverse((o) => {
    const mesh = o as THREE.Mesh, m = mesh.material as THREE.MeshStandardMaterial;
    if (!mesh.isMesh || !m.isMeshStandardMaterial) return;
    const pieces = m.userData.pieces as THREE.MeshStandardMaterial[] | undefined;
    if (pieces) mesh.material = joinedMaterial(pieces);
    else {
      const own = cloneBare(m);
      // The states scale the glow a material has: one with none of its own (Dragonsong's comets) stays dark.
      own.userData = { ...m.userData, ...(m.emissiveMap ? { glows: [{ index: placeOf(m), colour: own.emissive }] } : {}) };
      mesh.material = own;
    }
    makeFadable(mesh);
  });
}

function holdsMesh(o: THREE.Object3D): boolean { return (o as THREE.Mesh).isMesh || o.children.some(holdsMesh); }

// Cloning gives every mesh its own copy of the one skeleton, and each copy uploads its bones again
// every frame.
function shareSkeletons(object: THREE.Object3D): void {
  const kept: THREE.Skeleton[] = [];
  object.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const s = mesh.skeleton;
    const same = kept.find((k) => k.bones.length === s.bones.length && k.bones.every((b, i) => b === s.bones[i] && k.boneInverses[i].equals(s.boneInverses[i])));
    if (same) mesh.skeleton = same; else kept.push(s);
  });
}

// Face pieces whose shaders don't draw a surface of their own: face paint shows only when the
// character picked one, and the eye-socket occlusion darkens what is under it.
function shadeCharacter(o: THREE.Object3D): void {
  const mesh = o as THREE.Mesh;
  const m = mesh.material as THREE.MeshStandardMaterial | undefined;
  const shader = m?.userData?.shader as string | undefined;
  if (shader === 'charactertattoo.shpk') mesh.visible = false;
  else if (shader === 'characterocclusion.shpk') {
    // Its texture is white; the alpha says how much to darken. UNVERIFIED strength.
    mesh.material = new THREE.MeshBasicMaterial({ map: m!.map, color: 0x000000, opacity: 0.6, transparent: true, depthWrite: false });
    mesh.renderOrder = 1;
  }
}

// How much of a body shows, 0 to 1, by leaving out pixels: a see-through material would show its insides.
// UNVERIFIED: which pixels the game leaves out.
const fadable = new WeakMap<THREE.Material, (shown: { value: number }) => THREE.Material>();
function makeFadable(o: THREE.Object3D): void {
  const material = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
  if (!material?.isMeshStandardMaterial || fadable.has(material)) return;
  const before = material.onBeforeCompile, key = `${material.customProgramCacheKey()}|fade`;
  const patch = (m: THREE.Material, shown: { value: number }): THREE.Material => {
    m.onBeforeCompile = (shader, renderer) => {
      before.call(m, shader, renderer);
      shader.uniforms.shown = shown;
      shader.fragmentShader = `uniform float shown;\n${shader.fragmentShader}`
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (shown <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;');
    };
    m.customProgramCacheKey = () => key;
    return m;
  };
  patch(material, { value: 1 });
  // The same program, so a first fade compiles nothing.
  fadable.set(material, (shown) => {
    const copy = cloneBare(material), { pieces, glows } = material.userData as { pieces?: unknown; glows?: Glow[] };
    // A joined material's glow is in what its shader reads, which the copy shares; any other's is its own colour.
    copy.userData = { ...material.userData, ...(glows && !pieces ? { glows: glows.map((g) => ({ ...g, colour: copy.emissive })) } : {}) };
    return patch(copy, shown);
  });
}

// An instance's bodies share their materials with every other of the model until one fades.
export class BodyFade {
  private readonly shown = { value: 1 };
  private readonly own: THREE.Material[] = [];
  private split = false;

  constructor(private readonly object: THREE.Object3D) {}

  set(shown: number): void {
    this.shown.value = shown;
    if (shown >= 1 || this.split) return;
    this.split = true;
    const made = new Map<THREE.Material, THREE.Material>();
    this.object.traverse((o) => {
      const mesh = o as THREE.Mesh, shared = mesh.material as THREE.Material, copy = shared && fadable.get(shared);
      if (!copy) return;
      if (!made.has(shared)) made.set(shared, copy(this.shown));
      mesh.material = made.get(shared)!;
    });
    this.own.push(...made.values());
  }

  dispose(): void { for (const m of this.own) m.dispose(); }
}

// WebGL2 promises sixteen textures to a shader; the skeleton's takes one.
const MAX_MAPS = 14;

// A character comes as about a dozen pieces that differ only in texture, tint and cut-out. Drawn as
// one mesh they cost one draw: each vertex says which piece it belongs to.
function joinPieces(scene: THREE.Object3D): void {
  const pieces: THREE.SkinnedMesh[] = [];
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh, m = mesh.material as THREE.MeshStandardMaterial;
    if (mesh.isSkinnedMesh && mesh.visible && m.isMeshStandardMaterial && m.map && !m.transparent && !mesh.morphTargetInfluences) pieces.push(mesh);
  });
  const first = pieces[0];
  const alike = pieces.filter((p) => p.skeleton === first.skeleton && p.matrixWorld.equals(first.matrixWorld) && p.bindMatrix.equals(first.bindMatrix)
    && Object.keys(p.geometry.attributes).sort().join() === Object.keys(first.geometry.attributes).sort().join());
  let maps = 0;
  const materials = [...new Set(alike.map((p) => p.material as THREE.MeshStandardMaterial))].filter((m) => (maps += m.emissiveMap ? 2 : 1) <= MAX_MAPS);
  const joined = alike.filter((p) => materials.includes(p.material as THREE.MeshStandardMaterial));
  if (joined.length < 2) return;
  const geometry = mergeGeometries(joined.map((p) => {
    const g = p.geometry.clone();
    g.setAttribute('piece', new THREE.BufferAttribute(new Uint8Array(g.attributes.position.count).fill(materials.indexOf(p.material as THREE.MeshStandardMaterial)), 1));
    return g;
  }));
  if (!geometry) return;
  const mesh = new THREE.SkinnedMesh(geometry, joinedMaterial(materials));
  mesh.name = 'joined';
  first.parent!.add(mesh);
  mesh.position.copy(first.position); mesh.quaternion.copy(first.quaternion); mesh.scale.copy(first.scale);
  mesh.updateMatrixWorld(true);
  mesh.bind(first.skeleton, first.bindMatrix);
  for (const p of joined) p.removeFromParent();
}

function joinedMaterial(materials: THREE.MeshStandardMaterial[]): THREE.MeshStandardMaterial {
  const { roughness, metalness, side } = materials[0];
  // The first piece's map is set so three.js passes the texture coordinates on.
  const material = new THREE.MeshStandardMaterial({ roughness, metalness, side, map: materials[0].map, alphaTest: 0.5 });
  const glow = materials.map(() => new THREE.Color(1, 1, 1));
  material.userData = { pieces: materials, glows: materials.map((m, i) => ({ index: placeOf(m), colour: glow[i] })) };
  const glows = materials.flatMap((m, i) => (m.emissiveMap ? [i] : []));
  material.onBeforeCompile = (shader) => {
    materials.forEach((m, i) => { shader.uniforms[`map${i}`] = { value: m.map }; });
    materials.forEach((m, i) => { if (m.emissiveMap) shader.uniforms[`glow${i}`] = { value: m.emissiveMap }; });
    if (glows.length) shader.uniforms.pieceGlow = { value: glow };
    shader.uniforms.pieceTint = { value: materials.map((m) => m.color) };
    shader.uniforms.pieceCut = { value: materials.map((m) => m.alphaTest) };
    shader.vertexShader = `attribute float piece;\nflat varying int vPiece;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPiece = int(piece + 0.5);');
    const pick = materials.map((_, i) => `${i ? 'else ' : ''}if (vPiece == ${i}) texel = textureGrad(map${i}, vMapUv, across, down);`).join('\n');
    shader.fragmentShader = `flat varying int vPiece;\n${glows.length ? `uniform vec3 pieceGlow[${materials.length}];\n` : ''}${glows.map((i) => `uniform sampler2D glow${i};`).join('\n')}\n${materials.map((_, i) => `uniform sampler2D map${i};`).join('\n')}
uniform vec3 pieceTint[${materials.length}];\nuniform float pieceCut[${materials.length}];\n${shader.fragmentShader}`
      .replace('#include <map_fragment>', `vec2 across = dFdx(vMapUv), down = dFdy(vMapUv);\nvec4 texel = vec4(1.0);\n${pick}\ndiffuseColor *= vec4(texel.rgb * pieceTint[vPiece], texel.a);`)
      .replace('#include <emissivemap_fragment>', glows.map((i) => `if (vPiece == ${i}) totalEmissiveRadiance += textureGrad(glow${i}, vMapUv, across, down).rgb * pieceGlow[${i}];`).join('\n'))
      .replace('#include <alphatest_fragment>', 'if (diffuseColor.a < pieceCut[vPiece]) discard;\ndiffuseColor.a = 1.0;');
  };
  material.customProgramCacheKey = () => `pieces${materials.map((m) => (m.emissiveMap ? 'g' : 'p')).join('')}`;
  return material;
}
