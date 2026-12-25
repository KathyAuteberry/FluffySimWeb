import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface Gltf {
  bufferViews: { byteOffset?: number; byteLength: number }[];
  images?: { bufferView: number; mimeType: string }[];
  textures?: { source: number; sampler?: number }[];
  samplers?: { wrapS?: number; wrapT?: number }[];
}

const WRAPS: Record<number, THREE.Wrapping> = { 10497: THREE.RepeatWrapping, 33071: THREE.ClampToEdgeWrapping, 33648: THREE.MirroredRepeatWrapping };
const AT_ONCE = 6; // Pictures unpacked side by side: each takes up to 16 MB until it is uploaded.

// An arena file with its pictures left packed. It holds every phase's, half a gigabyte unpacked, of
// which one fight shows a fraction. The browser keeps the file itself, on disk if it likes.
export async function loadArenaFile(url: string): Promise<{ scene: THREE.Group; pictures: ArenaPictures } | null> {
  const response = await fetch(url);
  if (!response.ok || response.headers.get('content-type')?.includes('html')) return null;
  const file = await response.blob();
  const head = new DataView(await file.slice(0, 20).arrayBuffer());
  const text = await file.slice(20, 20 + head.getUint32(12, true)).text();
  const json = JSON.parse(text) as Gltf, start = 20 + head.getUint32(12, true) + 8;
  const packed = new Set((json.images ?? []).map((i) => i.bufferView));
  const span = (view: number): [number, number] => {
    const { byteOffset = 0, byteLength } = json.bufferViews[view];
    return [start + byteOffset, start + byteOffset + byteLength];
  };
  // Shapes lie in runs between the pictures: one read a run.
  const shapes = new Map<number, Promise<ArrayBuffer>>();
  for (let first = 0; first < json.bufferViews.length; first++) {
    if (packed.has(first)) continue;
    let last = first;
    while (last + 1 < json.bufferViews.length && !packed.has(last + 1)) last++;
    const from = span(first)[0], run = file.slice(from, span(last)[1]).arrayBuffer();
    for (let v = first; v <= last; v++) { const [a, b] = span(v); shapes.set(v, run.then((data) => data.slice(a - from, b - from))); }
    first = last;
  }
  const pictures = new ArenaPictures();
  const loader = new GLTFLoader().register(() => ({
    name: 'PACKED_PICTURES',
    loadBufferView: (view: number) => shapes.get(view)!,
    loadTexture: (index: number) => {
      const { source, sampler } = json.textures![index], image = json.images![source], wrap = json.samplers?.[sampler ?? -1];
      const texture = new THREE.Texture();
      texture.flipY = false;
      texture.wrapS = WRAPS[wrap?.wrapS ?? 10497];
      texture.wrapT = WRAPS[wrap?.wrapT ?? 10497];
      pictures.add(texture, file.slice(...span(image.bufferView), image.mimeType));
      return Promise.resolve(texture);
    },
  }));
  const gltf = await loader.parseAsync(text, '');
  return { scene: gltf.scene, pictures };
}

export class ArenaPictures {
  private readonly packed = new Map<THREE.Texture, Blob>();
  private readonly ready = new Set<THREE.Texture>();
  private readonly asked = new Map<THREE.Texture, { done: Promise<void>; settle: () => void }>();
  private waiting: THREE.Texture[] = [];
  private busy = 0;
  private closed = false;

  add(texture: THREE.Texture, picture: Blob): void { this.packed.set(texture, picture); }
  get counts(): { all: number; ready: number } { return { all: this.packed.size, ready: this.ready.size }; }

  // The pictures of a material that still have to be unpacked.
  missing(material: THREE.Material): THREE.Texture[] {
    const second = (material.userData.layerUniforms as { second?: { value: THREE.Texture } } | undefined)?.second?.value;
    return [...Object.values(material), second].filter((t): t is THREE.Texture => t instanceof THREE.Texture && this.packed.has(t) && !this.ready.has(t));
  }

  // Pictures needed now go before the ones prepared ahead.
  async load(textures: Set<THREE.Texture>, renderer: THREE.WebGLRenderer, now = false): Promise<void> {
    const work: Promise<void>[] = [], fresh: THREE.Texture[] = [];
    for (const t of textures) {
      if (this.ready.has(t)) continue;
      let ask = this.asked.get(t);
      if (!ask) {
        let settle = (): void => {};
        this.asked.set(t, ask = { done: new Promise((r) => { settle = r; }), settle });
        fresh.push(t);
      }
      work.push(ask.done);
    }
    if (now) this.waiting = [...fresh, ...this.waiting.filter((t) => textures.has(t)), ...this.waiting.filter((t) => !textures.has(t))];
    else this.waiting.push(...fresh);
    while (this.busy < AT_ONCE && this.waiting.length) { this.busy++; void this.run(renderer); }
    await Promise.all(work);
  }

  private async run(renderer: THREE.WebGLRenderer): Promise<void> {
    for (let t = this.waiting.shift(); t; t = this.waiting.shift()) {
      await this.unpack(t, renderer).catch((e) => { console.warn('could not unpack an arena picture', e); });
      this.ready.add(t); // One that failed stays blank rather than hiding its piece for good.
      this.asked.get(t)?.settle();
      this.asked.delete(t);
    }
    this.busy--;
  }

  private async unpack(texture: THREE.Texture, renderer: THREE.WebGLRenderer): Promise<void> {
    if (this.closed) return;
    const image = await createImageBitmap(this.packed.get(texture)!, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    if (!this.closed) {
      texture.image = image;
      texture.needsUpdate = true;
      renderer.initTexture(texture);
    }
    // The graphics card has its own copy now.
    image.close();
  }

  // The graphics card lost its copies.
  forget(): void { this.ready.clear(); }
  close(): void { this.closed = true; }
}
