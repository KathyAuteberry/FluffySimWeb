import * as THREE from 'three';
import type { ModelLibrary } from './models';
import type { VfxSystem } from './vfx';

interface Assets {
  action?: number[]; bnpcBase?: number[]; classJob?: number[]; groundVfx?: number[]; lockon?: number[];
  status?: number[]; tether?: number[]; vfx?: string[];
}

const DUMP = `${import.meta.env.BASE_URL}data/dump/`;
const WAYMARKS = ['a', 'b', 'c', 'd', '1', '2', '3', '4'].map((f) => `vfx/common/eff/fld_mark_${f}0f.avfx`);

// Loads what a scenario will show and compiles its shaders before the scenario needs them: met for
// the first time in the middle of a fight, each held up the frame it appeared in.
export class Warmer {
  private readonly done = new Set<string>();
  // The scene is drawn both to the canvas and, under a radial blur, to an HDR target, and three.js
  // compiles a shader for each.
  private readonly hdr = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.Camera,
    private readonly vfx: VfxSystem, private readonly models: ModelLibrary) {}

  async scenario(id: string): Promise<void> {
    const assets = await this.assetsOf(id);
    if (!assets) return;
    for (const job of assets.classJob ?? []) await this.once(`job:${job}`, async () => this.object((await this.models.human(job))?.object));
    for (const base of assets.bnpcBase ?? []) await this.once(`bnpc:${base}`, async () => this.object((await this.models.instance(base))?.object));
    for (const path of await this.effects(assets)) await this.once(path, () => this.effect(path));
  }

  private async assetsOf(id: string): Promise<Assets | null> {
    try {
      const index = await (await fetch(`${DUMP}index.json`)).json() as { scenarios: { id: string; file: string }[] };
      const file = index.scenarios.find((s) => s.id === id)?.file;
      return file ? (await (await fetch(DUMP + encodeURIComponent(file))).json()).assets : null;
    } catch { return null; }
  }

  private async effects(assets: Assets): Promise<Set<string>> {
    await this.vfx.ready;
    const bases = assets.bnpcBase ?? [];
    const skeletons = [null, ...new Set(bases.map((b) => this.models.skeleton(b)).filter((s) => s))];
    const paths = new Set<string>([...WAYMARKS, ...(assets.vfx ?? [])]);
    const add = (path: string | null | undefined): void => { if (path?.endsWith('.avfx')) paths.add(path); };
    for (const id of assets.tether ?? []) add(this.vfx.tetherPath(id));
    for (const id of assets.lockon ?? []) add(this.vfx.lockonPath(id));
    for (const id of assets.groundVfx ?? []) add(this.vfx.groundPath(id));
    for (const id of assets.status ?? []) this.vfx.statusLoopPaths(id).forEach(add);
    for (const id of assets.action ?? []) {
      const fx = this.vfx.action(id);
      add(fx?.castVfx);
      for (const key of [fx?.cast, fx?.release, fx?.hit])
        for (const skeleton of skeletons) for (const e of this.vfx.timeline(key, skeleton)) add(e.path);
      for (const base of bases) for (const e of this.models.castFx(base, id)) add(e.Path);
    }
    return paths;
  }

  private async once(key: string, load: () => Promise<void>): Promise<void> {
    if (this.done.has(key)) return;
    this.done.add(key);
    await load().catch(() => {});
  }

  private async effect(path: string): Promise<void> {
    const sample = await this.vfx.sample(path);
    if (!sample) return;
    await this.object(sample.group);
    sample.dispose();
  }

  async object(object: THREE.Object3D | undefined, scene = this.scene): Promise<void> {
    if (!object) return;
    const textures = new Set<THREE.Texture>();
    object.traverse((o) => {
      const material = (o as THREE.Mesh).material;
      for (const m of Array.isArray(material) ? material : material ? [material] : [])
        for (const value of Object.values(m)) if (value instanceof THREE.Texture && value.image) textures.add(value);
    });
    for (const extra of (object.userData.textures ?? []) as THREE.Texture[]) textures.add(extra);
    for (const texture of textures) {
      this.renderer.initTexture(texture);
      await nextTask();
    }
    for (const target of [this.hdr, null]) {
      const before = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(target);
      const compiled = this.renderer.compileAsync(object, this.camera, scene);
      this.renderer.setRenderTarget(before);
      await compiled;
    }
    this.compiled();
  }

  // three.js throws a shader away with the last material using it, so a short effect compiled its
  // shaders again each time it played. Counting ourselves as a user keeps every one.
  private readonly kept = new WeakSet<object>();
  compiled(): void {
    for (const program of this.renderer.info.programs ?? []) {
      if (this.kept.has(program)) continue;
      this.kept.add(program);
      program.usedTimes++;
    }
  }
}

const nextTask = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve); });
