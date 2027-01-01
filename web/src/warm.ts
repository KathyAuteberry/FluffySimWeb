import * as THREE from 'three';
import { FORM, type ModelLibrary } from './models';
import type { VfxSystem } from './vfx';

interface Assets {
  action?: number[]; actionTimeline?: number[]; bnpcBase?: number[]; transformation?: number[]; classJob?: number[]; limitBreak?: number[]; eobj?: number[]; groundVfx?: number[]; lockon?: number[];
  status?: number[]; statusLoop?: number[]; tether?: number[]; territory?: number[]; vfx?: string[];
}

const DUMP = `${import.meta.env.BASE_URL}data/dump/`;
export const AIM = 'vfx/common/eff/gl_target1.avfx';
const WAYMARKS = ['a', 'b', 'c', 'd', '1', '2', '3', '4'].map((f) => `vfx/common/eff/fld_mark_${f}0f.avfx`);

// Loads what a scenario will show and compiles its shaders before the scenario needs them: met for
// the first time in the middle of a fight, each held up the frame it appeared in.
async function eobjects(): Promise<Record<string, { effects: { path: string }[]; pieces?: object }>> {
  return await (await fetch(`${import.meta.env.BASE_URL}assets/eobj.json`)).json().catch(() => ({}));
}

export class Warmer {
  private readonly done = new Set<string>();
  // The scene is drawn to an HDR target, for which three.js compiles its shaders differently than
  // for the canvas.
  private readonly hdr = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.Camera,
    private readonly vfx: VfxSystem, private readonly models: ModelLibrary,
    private readonly prop: (eobj: number) => Promise<void>) {}

  async scenario(id: string): Promise<void> {
    const assets = await this.assetsOf(id);
    if (!assets) return;
    const effects = await this.effects(assets);
    this.count((assets.classJob?.length ?? 0) + this.bodies(assets).length + effects.size);
    for (const job of assets.classJob ?? []) await this.once(`job:${job}`, async () => this.object((await this.models.human(job))?.object));
    for (const base of this.bodies(assets)) await this.once(`bnpc:${base}`, async () => this.object((await this.models.instance(base))?.object));
    if (assets.eobj?.length) {
      const known = await eobjects();
      for (const id of assets.eobj) if (known[id]?.pieces) { this.count(1); await this.once(`eobj:${id}`, () => this.prop(id)); }
    }
    for (const path of effects) await this.once(path, () => this.effect(path));
  }

  async paths(paths: Iterable<string>): Promise<void> {
    const all = [...paths];
    this.count(all.length);
    await this.vfx.ready;
    for (const path of all) await this.once(path, () => this.effect(path));
  }

  // What actions of the party start.
  async actions(ids: number[]): Promise<void> {
    await this.vfx.ready;
    await this.paths(this.started(ids));
  }

  private started(ids: number[]): string[] {
    return ids.flatMap((id) => {
      const fx = this.vfx.action(id);
      return [fx?.castVfx ?? '', ...[fx?.cast, fx?.release, fx?.hit].flatMap((key) => this.vfx.timeline(key, null).map((e) => e.path))];
    }).filter((path) => path.endsWith('.avfx'));
  }

  // The arena a scenario begins in, and its middle.
  async place(id: string): Promise<{ territory: number; origin: [number, number, number] } | null> {
    const known = await this.known(id), territory = known?.assets.territory?.[0], origin = known?.runs?.[0]?.origin;
    return territory && origin ? { territory, origin } : null;
  }

  private async assetsOf(id: string): Promise<Assets | null> { return (await this.known(id))?.assets ?? null; }

  private async known(id: string): Promise<{ assets: Assets; runs?: { origin?: [number, number, number] }[] } | null> {
    try {
      const file = (await this.index())?.scenarios.find((s) => s.id === id)?.file;
      return file ? await (await fetch(DUMP + encodeURIComponent(file))).json() : null;
    } catch { return null; }
  }

  // The battle NPCs it spawns, and the forms they turn into.
  private bodies(assets: Assets): number[] { return [...assets.bnpcBase ?? [], ...(assets.transformation ?? []).map((t) => FORM + t)]; }

  private async effects(assets: Assets): Promise<Set<string>> {
    await this.vfx.ready;
    const bases = this.bodies(assets);
    const skeletons = [null, ...new Set(bases.map((b) => this.models.skeleton(b)).filter((s) => s))];
    const paths = new Set<string>([AIM, ...WAYMARKS, ...(assets.vfx ?? [])]);
    const add = (path: string | null | undefined): void => { if (path?.endsWith('.avfx')) paths.add(path); };
    for (const id of assets.tether ?? []) add(this.vfx.tetherPath(id));
    for (const id of assets.lockon ?? []) add(this.vfx.lockonPath(id));
    for (const id of assets.groundVfx ?? []) add(this.vfx.groundPath(id));
    for (const base of bases) add(this.models.vfx(base));
    if (assets.eobj?.length) {
      const placed = await eobjects();
      for (const id of assets.eobj) for (const e of placed[id]?.effects ?? []) add(e.path);
    }
    for (const id of assets.status ?? []) this.vfx.statusLoopPaths(id).forEach(add);
    if (assets.statusLoop?.length) {
      const loops = await (await fetch(`${import.meta.env.BASE_URL}assets/vfx/loops.json`)).json().catch(() => ({})) as Record<string, string[]>;
      for (const row of assets.statusLoop) loops[row]?.forEach(add);
    }
    for (const id of assets.actionTimeline ?? [])
      for (const skeleton of skeletons) for (const e of this.vfx.timeline(this.vfx.playedKey(id), skeleton)) add(e.path);
    for (const id of assets.action ?? []) {
      const fx = this.vfx.action(id);
      add(fx?.castVfx);
      for (const key of [fx?.cast, fx?.release, fx?.hit])
        for (const skeleton of skeletons) for (const e of this.vfx.timeline(key, skeleton)) add(e.path);
      for (const base of bases) for (const e of this.models.castFx(base, id)) add(e.Path);
    }
    for (const bars of assets.limitBreak ?? [])
      for (const job of assets.classJob ?? []) { const id = this.models.limit(job, bars); if (id) this.started([id]).forEach(add); }
    return paths;
  }

  private async once(key: string, load: () => Promise<void>): Promise<void> {
    if (!this.done.has(key)) {
      this.done.add(key);
      await load().catch((e) => { console.warn('could not prepare', key, e); });
    }
    this.ready++;
  }

  // How many things have been asked for and how many of them are there, since the page opened.
  asked = 0;
  ready = 0;
  private count(more: number): void { this.asked += more; }
  // The same for work of the arena's own, a few steps at a time.
  async step<T>(work: Promise<T>): Promise<T> {
    this.count(1);
    try { return await work; } finally { this.ready++; }
  }

  async lasts(id: string): Promise<number | null> {
    const known = (await this.index())?.scenarios.find((s) => s.id === id);
    return known?.seconds ?? known?.runs?.[0]?.duration ?? null;
  }

  private async index(): Promise<{ scenarios: { id: string; file: string; seconds?: number; runs?: { duration: number }[] }[] } | null> {
    try { return await (await fetch(`${DUMP}index.json`)).json(); } catch { return null; }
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
      await this.breathe();
    }
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.hdr);
    const compiled = this.renderer.compileAsync(object, this.camera, scene);
    this.renderer.setRenderTarget(before);
    await compiled;
    this.draw(object, scene);
    this.compiled();
  }

  // Drawn once out of sight: the driver finishes a shader, and three.js uploads a shape, only when
  // something is drawn with it.
  private draw(object: THREE.Object3D, scene: THREE.Scene): void {
    const undo: (() => void)[] = [];
    object.traverse((o) => {
      const { visible, frustumCulled } = o, mesh = o as THREE.InstancedMesh;
      undo.push(() => { o.visible = visible; o.frustumCulled = frustumCulled; });
      o.visible = true; o.frustumCulled = false;
      const geometry = mesh.geometry as THREE.InstancedBufferGeometry | undefined;
      if (mesh.isInstancedMesh && !mesh.count) { mesh.count = 1; undo.push(() => { mesh.count = 0; }); }
      else if (geometry?.isInstancedBufferGeometry) { const n = geometry.instanceCount; geometry.instanceCount = 1; undo.push(() => { geometry.instanceCount = n; }); }
    });
    const before = this.renderer.getRenderTarget();
    // Listed without being added: some of what is warmed belongs to another parent.
    scene.children.push(object);
    this.renderer.setRenderTarget(this.hdr);
    this.renderer.render(scene, this.camera);
    this.renderer.setRenderTarget(before);
    scene.children.splice(scene.children.indexOf(object), 1);
    for (const f of undo) f();
  }

  // Lets the page draw and answer once it has been kept waiting a while.
  private worked = 0;
  private async breathe(): Promise<void> {
    if (performance.now() - this.worked < SPELL) return;
    await new Promise((resolve) => { setTimeout(resolve); });
    this.worked = performance.now();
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

const SPELL = 12; // Milliseconds of work between the frames it lets through.
