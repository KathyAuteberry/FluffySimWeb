import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface Gltf {
  bufferViews: { byteOffset?: number; byteLength: number }[];
  images?: { bufferView: number; mimeType: string }[];
  textures?: { source: number; sampler?: number }[];
  samplers?: { wrapS?: number; wrapT?: number }[];
}

const WRAPS: Record<number, THREE.Wrapping> = { 10497: THREE.RepeatWrapping, 33071: THREE.ClampToEdgeWrapping, 33648: THREE.MirroredRepeatWrapping };
const AT_ONCE = 6; // Parts read side by side: a picture takes up to 16 MB until it is uploaded.

const HEAD = 2 << 20;         // Asked for first: the arenas' own descriptions are smaller.
const GAP = 256 << 10;        // What lies between two shapes is read along with them up to this.
const PICTURES = 4 << 20;     // Neighbouring pictures are read together up to this.
const TRIES = 3;

type Part = (from: number, to: number) => Promise<Blob>;

// A file read in parts, where the server gives them. The browser's own store (asset-sw.js, assets.ts)
// and simpler servers answer with the whole file, which is then cut up here.
async function openParts(url: string): Promise<{ head: Blob; part: Part } | null> {
  const first = await fetch(url, { headers: { Range: `bytes=0-${HEAD - 1}` } });
  if (!first.ok || first.headers.get('content-type')?.includes('html')) return null;
  const head = await first.blob(), version = first.headers.get('etag') ?? first.headers.get('last-modified');
  if (first.status !== 206) return { head, part: async (from, to) => head.slice(from, to) };
  const part: Part = async (from, to) => {
    if (to <= head.size) return head.slice(from, to);
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await fetch(url, { headers: { Range: `bytes=${from}-${to - 1}` } });
        if (r.status !== 206 || (r.headers.get('etag') ?? r.headers.get('last-modified')) !== version) throw new Error(`the arena file changed while it was read (${r.status})`);
        const data = await r.blob();
        if (data.size !== to - from) throw new Error('a part of the arena file came incomplete');
        return data;
      } catch (e) {
        if (attempt >= TRIES) throw e;
        await new Promise((done) => setTimeout(done, 500 * attempt));
      }
    }
  };
  return { head, part };
}

// An arena file whose shapes and pictures stay where they are until a piece shows: on the server where
// it gives parts of a file, and packed. It holds every phase's, half a gigabyte unpacked, of which one
// fight shows a fraction.
export async function loadArenaFile(url: string): Promise<{ scene: THREE.Group; parts: ArenaParts } | null> {
  const file = await openParts(url);
  if (!file) return null;
  const intro = new DataView(await file.head.slice(0, 20).arrayBuffer()), start = 20 + intro.getUint32(12, true) + 8;
  const text = await (await file.part(20, start - 8)).text();
  const json = JSON.parse(text) as Gltf;
  const span = (view: number): Span => {
    const { byteOffset = 0, byteLength } = json.bufferViews[view];
    return [start + byteOffset, start + byteOffset + byteLength];
  };
  const parts = new ArenaParts(file.part);
  // The attributes three.js makes look straight into these; the file itself gives each shape's bounds.
  const empty = new Map<ArrayBufferLike, Span>();
  const loader = new GLTFLoader().register(() => ({
    name: 'PARTS_ON_DEMAND',
    loadBufferView: (view: number) => {
      const buffer = new ArrayBuffer(json.bufferViews[view].byteLength);
      empty.set(buffer, span(view));
      return Promise.resolve(buffer);
    },
    loadTexture: (index: number) => {
      const { source, sampler } = json.textures![index], image = json.images![source], wrap = json.samplers?.[sampler ?? -1];
      const texture = new THREE.Texture();
      texture.flipY = false;
      texture.wrapS = WRAPS[wrap?.wrapS ?? 10497];
      texture.wrapT = WRAPS[wrap?.wrapT ?? 10497];
      texture.userData.bytes = json.bufferViews[image.bufferView].byteLength;
      parts.addPicture(texture, span(image.bufferView), image.mimeType);
      return Promise.resolve(texture);
    },
  }));
  const gltf = await loader.parseAsync(text, '');
  gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.addShape((o as THREE.Mesh).geometry, empty); });
  return { scene: gltf.scene, parts };
}

type Span = [from: number, to: number];
type Item = THREE.Texture | THREE.BufferGeometry;
interface Job { items: Item[]; span: Span }

export class ArenaParts {
  private readonly pictures = new Map<THREE.Texture, { span: Span; type: string }>();
  private readonly shapes = new Map<THREE.BufferGeometry, { span: Span; attributes: { attribute: THREE.BufferAttribute; span: Span }[] }>();
  private readonly ready = new Set<Item>();
  private readonly asked = new Map<Item, { done: Promise<void>; settle: () => void }>();
  private waiting: Job[] = [];
  private busy = 0;
  private closed = false;

  constructor(private readonly read: Part) {}
  addPicture(texture: THREE.Texture, span: Span, type: string): void { this.pictures.set(texture, { span, type }); }
  addShape(geometry: THREE.BufferGeometry, places: Map<ArrayBufferLike, Span>): void {
    if (this.shapes.has(geometry)) return;
    const attributes = [...Object.values(geometry.attributes), geometry.index]
      .filter((a): a is THREE.BufferAttribute => !!a && places.has(a.array.buffer)).map((attribute) => ({ attribute, span: places.get(attribute.array.buffer)! }));
    this.shapes.set(geometry, { span: [Math.min(...attributes.map((a) => a.span[0])), Math.max(...attributes.map((a) => a.span[1]))], attributes });
  }
  get counts(): { all: number; ready: number } { return { all: this.pictures.size + this.shapes.size, ready: this.ready.size }; }

  // What a mesh still lacks.
  missing(mesh: THREE.Mesh): Item[] {
    const material = mesh.material as THREE.Material;
    const uniforms = { ...(material as THREE.ShaderMaterial).uniforms, ...material.userData.layerUniforms as Record<string, THREE.IUniform> };
    const pictures = [...new Set([...Object.values(material), ...Object.values(uniforms).map((u) => u.value)])].filter((t): t is THREE.Texture => t instanceof THREE.Texture && this.pictures.has(t));
    return [...pictures, ...(this.shapes.has(mesh.geometry) ? [mesh.geometry] : [])].filter((i) => !this.ready.has(i));
  }

  // Parts needed now go before the ones prepared ahead.
  async load(items: Set<Item>, renderer: THREE.WebGLRenderer, now = false): Promise<void> {
    const work: Promise<void>[] = [], fresh: Item[] = [];
    for (const item of items) {
      if (this.ready.has(item)) continue;
      let ask = this.asked.get(item);
      if (!ask) {
        let settle = (): void => {};
        this.asked.set(item, ask = { done: new Promise((r) => { settle = r; }), settle });
        fresh.push(item);
      }
      work.push(ask.done);
    }
    const jobs = this.jobs(fresh), wanted = (j: Job): boolean => j.items.some((i) => items.has(i));
    if (now) this.waiting = [...jobs, ...this.waiting.filter(wanted), ...this.waiting.filter((j) => !wanted(j))];
    else this.waiting.push(...jobs);
    while (this.busy < AT_ONCE && this.waiting.length) { this.busy++; void this.run(renderer); }
    await Promise.all(work);
  }

  // Neighbours are read together: the shapes, which are small, before the pictures.
  private jobs(items: Item[]): Job[] {
    const jobs: Job[] = [];
    const shapes = items.filter((i): i is THREE.BufferGeometry => i instanceof THREE.BufferGeometry).sort((a, b) => this.shapes.get(a)!.span[0] - this.shapes.get(b)!.span[0]);
    for (const shape of shapes) {
      const { span } = this.shapes.get(shape)!, last = jobs[jobs.length - 1];
      if (last && span[0] - last.span[1] <= GAP) { last.items.push(shape); last.span[1] = Math.max(last.span[1], span[1]); } else jobs.push({ items: [shape], span: [...span] });
    }
    let last: Job | undefined;
    for (const item of items.filter((i) => i instanceof THREE.Texture).sort((a, b) => this.pictures.get(a)!.span[0] - this.pictures.get(b)!.span[0])) {
      const { span } = this.pictures.get(item)!;
      if (last && span[0] - last.span[1] <= GAP && span[1] - last.span[0] <= PICTURES) { last.items.push(item); last.span[1] = Math.max(last.span[1], span[1]); }
      else jobs.push(last = { items: [item], span: [...span] });
    }
    return jobs;
  }

  private async run(renderer: THREE.WebGLRenderer): Promise<void> {
    for (let job = this.waiting.shift(); job; job = this.waiting.shift()) {
      await this.take(job, renderer).catch((e) => { console.warn('could not read a part of the arena', e); });
      for (const item of job.items) {
        this.ready.add(item); // One that failed stays blank rather than hiding its piece for good.
        this.asked.get(item)?.settle();
        this.asked.delete(item);
      }
    }
    this.busy--;
  }

  private async take(job: Job, renderer: THREE.WebGLRenderer): Promise<void> {
    if (this.closed) return;
    const data = await this.read(...job.span);
    if (job.items[0] instanceof THREE.Texture) {
      for (const item of job.items as THREE.Texture[]) {
        const { span, type } = this.pictures.get(item)!;
        await this.unpack(item, data.slice(span[0] - job.span[0], span[1] - job.span[0], type), renderer).catch((e) => { console.warn('could not unpack a picture of the arena', e); });
      }
      return;
    }
    const bytes = new Uint8Array(await data.arrayBuffer());
    for (const item of job.items) for (const { attribute, span } of this.shapes.get(item as THREE.BufferGeometry)!.attributes) {
      new Uint8Array(attribute.array.buffer).set(bytes.subarray(span[0] - job.span[0], span[1] - job.span[0]));
      attribute.needsUpdate = true;
    }
  }

  private async unpack(texture: THREE.Texture, picture: Blob, renderer: THREE.WebGLRenderer): Promise<void> {
    const image = await createImageBitmap(picture, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    if (!this.closed) {
      texture.image = image;
      texture.needsUpdate = true;
      renderer.initTexture(texture);
    }
    // The graphics card has its own copy now.
    image.close();
  }

  // The graphics card lost its copies; only shapes have another.
  forget(): void { for (const picture of this.pictures.keys()) this.ready.delete(picture); }
  close(): void { this.closed = true; }
}
