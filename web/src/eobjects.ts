import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { EventObject } from './types';

// As tools/Extract/EObjs.cs and MapStates.cs write them: where the pieces with models stand, and what each state's
// timeline does to them. A place is nine numbers: position, rotation in radians, scale.
interface Move { Piece: number; At: number; Frames: number; Axes: Record<string, [frame: number, value: number, slopeIn: number, slopeOut: number][]> }
type Show = [piece: number, at: number, frames: number, on: number];
export interface EventModel {
  pieces?: Record<string, number[]>;
  moves?: Record<string, { Shows: Show[]; Moves: Move[] }>;
}

interface Piece { node: THREE.Group; place: number[]; rest: THREE.Matrix4; gone?: number }
interface Standing { root: THREE.Group; pieces: Map<number, Piece>; since: number; shows: Show[]; moves: Move[] }

// The models of event objects: the statues behind Kefka's arena rise, sink and turn with their states.
export class EventModels {
  readonly group = new THREE.Group();
  shade: (material: THREE.Material) => THREE.Material = (m) => m;
  private readonly loader = new GLTFLoader();
  private readonly files = new Map<number, Promise<THREE.Group | null>>();
  private readonly standing = new Map<number, Standing>();
  private clock = 0;

  file(eobj: number): Promise<THREE.Group | null> {
    let file = this.files.get(eobj);
    if (!file) this.files.set(eobj, file = this.loader.loadAsync(`${import.meta.env.BASE_URL}assets/eobj/${eobj}.glb`).then((gltf) => {
      const shaded = new Map<THREE.Material, THREE.Material>();
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || Array.isArray(mesh.material)) return;
        let m = shaded.get(mesh.material);
        if (!m) shaded.set(mesh.material, m = this.shade(mesh.material));
        mesh.material = m;
      });
      return gltf.scene;
    }).catch((e) => { console.warn(`event object ${eobj}`, e); return null; }));
    return file;
  }

  play(o: EventObject, model: EventModel, bits: string[]): void {
    if (!model.pieces) return;
    let s = this.standing.get(o.id);
    if (!s) {
      const root = new THREE.Group();
      root.position.set(o.x, o.y, o.z);
      root.rotation.y = o.rot;
      const pieces = new Map(Object.entries(model.pieces).map(([id, place]) => {
        const node = new THREE.Group();
        root.add(node);
        settle(node, place);
        return [Number(id), { node, place: [...place], rest: node.matrix.clone().invert() }];
      }));
      this.standing.set(o.id, s = { root, pieces, since: 0, shows: [], moves: [] });
      this.group.add(root);
      void this.file(o.eobj).then((file) => {
        for (const child of file?.children ?? []) pieces.get(parseInt(child.name))?.node.add(child.clone());
        root.updateMatrixWorld(true);
      });
    }
    const told = bits.flatMap((bit) => model.moves?.[bit] ?? []);
    if (!told.length) return;
    s.since = this.clock;
    s.shows = told.flatMap((t) => t.Shows).sort((a, b) => a[1] - b[1]);
    s.moves = told.flatMap((t) => t.Moves).sort((a, b) => a.At - b.At);
    this.follow(s);
  }

  end(object: number): void {
    const s = this.standing.get(object);
    if (!s) return;
    this.group.remove(s.root);
    this.standing.delete(object);
  }

  clear(): void { for (const id of [...this.standing.keys()]) this.end(id); }

  // Where a piece has taken what the file placed on it; null while it is hidden, undefined for what no piece holds.
  carried(object: number, sub: number): THREE.Matrix4 | null | undefined {
    const piece = this.standing.get(object)?.pieces.get(sub >>> 24);
    return piece && (piece.node.visible ? carry.multiplyMatrices(piece.node.matrix, piece.rest) : null);
  }

  update(dt: number): void {
    this.clock += dt;
    for (const s of this.standing.values()) this.follow(s);
  }

  private follow(s: Standing): void {
    if (!s.shows.length && !s.moves.length) return;
    const frame = (this.clock - s.since) * 30;
    // UNVERIFIED: a piece that fades in shows at once here, and one that fades out goes when it is done.
    s.shows = s.shows.filter(([id, at, frames, on]) => {
      if (frame < (on ? at : at + (frames > 1 ? frames : 0))) return true;
      const piece = s.pieces.get(id);
      if (piece) piece.node.visible = !!on;
      return false;
    });
    s.moves = s.moves.filter((m) => {
      if (frame < m.At) return true;
      const piece = s.pieces.get(m.Piece);
      if (!piece) return false;
      const into = Math.min(frame - m.At, m.Frames);
      for (const [axis, keys] of Object.entries(m.Axes)) piece.place[Number(axis)] = along(keys, into);
      settle(piece.node, piece.place);
      return frame - m.At < m.Frames;
    });
    s.root.updateMatrixWorld(true);
  }
}

const carry = new THREE.Matrix4();

function settle(node: THREE.Object3D, [x, y, z, rx, ry, rz, sx, sy, sz]: number[]): void {
  node.position.set(x, y, z);
  node.rotation.set(rx, ry, rz, 'ZYX'); // About X first, then Y, then Z.
  node.scale.set(sx, sy, sz);
  node.updateMatrix();
}

function along(keys: Move['Axes'][string], frame: number): number {
  const next = keys.findIndex((k) => k[0] > frame);
  if (next <= 0) return keys.at(next)![1];
  const [t0, a, , out] = keys[next - 1], [t1, b, into] = keys[next], d = t1 - t0, t = (frame - t0) / d;
  return a * (1 + 2 * t) * (1 - t) ** 2 + out * d * t * (1 - t) ** 2 + b * t * t * (3 - 2 * t) + into * d * t * t * (t - 1);
}
