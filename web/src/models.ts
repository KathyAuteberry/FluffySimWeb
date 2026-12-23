import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface ModelInstance { object: THREE.Object3D; clips: THREE.AnimationClip[]; }

export interface AnimFx { Time: number; Duration: number; Path: string }
interface BnpcEntry { File: string | null; Scale: number; Type: number; Invisible?: boolean; Casts?: Record<string, string>; Skeleton?: string; CastFx?: Record<string, AnimFx[]> }

// Battle NPC models tools/Extract wrote (assets/bnpc), keyed by BNpcBase id.
export class ModelLibrary {
  private manifest: Record<string, BnpcEntry> = {};
  private humans: Record<string, string> = {};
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
  }

  hasHuman(job: number): boolean { return !!this.humans[job]; }

  human(job: number): Promise<ModelInstance | null> {
    const file = this.humans[job];
    return file ? this.instanceOf(`humans/${file}`) : Promise.resolve(null);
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

  scale(bnpcBase: number): number { return this.manifest[bnpcBase]?.Scale || 1; }

  has(bnpcBase: number): boolean { return !!this.manifest[bnpcBase]?.File; }

  invisible(bnpcBase: number): boolean { return !!this.manifest[bnpcBase]?.Invisible; }

  // ModelChara type 0 has no model at all: script helpers that retail never draws.
  empty(bnpcBase: number): boolean { return this.manifest[bnpcBase]?.Type === 0; }

  instance(bnpcBase: number): Promise<ModelInstance | null> {
    const entry = this.manifest[bnpcBase];
    return entry?.File ? this.instanceOf(`bnpc/${entry.File}`) : Promise.resolve(null);
  }

  private async instanceOf(file: string): Promise<ModelInstance | null> {
    let template = this.loading.get(file);
    if (!template) {
      template = this.loader.loadAsync(`${import.meta.env.BASE_URL}assets/${file}`)
        .then((gltf) => { gltf.scene.traverse(shadeCharacter); return gltf; })
        .catch((e) => { console.warn(`model ${file}`, e); return null; });
      this.loading.set(file, template);
    }
    const gltf = await template;
    if (!gltf) return null;
    const object = cloneSkinned(gltf.scene);
    object.traverse((o) => { o.frustumCulled = false; });
    shareSkeletons(object);
    return { object, clips: gltf.animations };
  }
}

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
