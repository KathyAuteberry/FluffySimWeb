import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface ModelInstance { object: THREE.Object3D; clips: THREE.AnimationClip[]; }

interface BnpcEntry { File: string | null; Scale: number; Type: number; Invisible?: boolean; }

// Battle NPC models tools/Extract wrote (assets/bnpc), keyed by BNpcBase id.
export class ModelLibrary {
  private manifest: Record<string, BnpcEntry> = {};
  private readonly loading = new Map<string, Promise<GLTF | null>>();
  private readonly loader = new GLTFLoader();

  async load(): Promise<void> {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/bnpc/manifest.json`);
      if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.manifest = await r.json();
    } catch { /* no models extracted */ }
  }

  scale(bnpcBase: number): number { return this.manifest[bnpcBase]?.Scale || 1; }

  has(bnpcBase: number): boolean { return !!this.manifest[bnpcBase]?.File; }

  invisible(bnpcBase: number): boolean { return !!this.manifest[bnpcBase]?.Invisible; }

  async instance(bnpcBase: number): Promise<ModelInstance | null> {
    const entry = this.manifest[bnpcBase];
    if (!entry?.File) return null;
    let template = this.loading.get(entry.File);
    if (!template) {
      template = this.loader.loadAsync(`${import.meta.env.BASE_URL}assets/bnpc/${entry.File}`)
        .catch((e) => { console.warn(`model ${entry.File}`, e); return null; });
      this.loading.set(entry.File, template);
    }
    const gltf = await template;
    if (!gltf) return null;
    const object = cloneSkinned(gltf.scene);
    object.traverse((o) => { o.frustumCulled = false; });
    return { object, clips: gltf.animations };
  }
}
