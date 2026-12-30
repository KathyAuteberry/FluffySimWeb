import * as THREE from 'three';

const PLACE = 12 + 4; // Three rows of the matrix, then the colour.

export interface BatchUv { name: string; layout: string }

// Each texture's place takes six numbers; the soft fade and the distortion's strength one each.
function strideOf(textures: number): number { return PLACE + Math.ceil((textures * 6 + 2) / 4) * 4; }

// Whether a kind's shader stays within the 16 attributes WebGL promises: position, uv and colour,
// `more` of the model's own, and the batch's. One is kept spare: a shader of exactly 16 was refused
// here with "Too many attributes" (seen once, in Light Rampant; the reason is not known).
export function fitsBatch(textures: number, more: number): boolean { return 3 + more + strideOf(textures) / 4 <= 15; }

// Many particles of one kind in one draw, in the order they were added.
export class ParticleBatch {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  private readonly stride: number;
  private buffer!: THREE.InstancedInterleavedBuffer;
  private count = 0;

  // `uvs` names what places each texture in the shader, and the attribute it reads: vMapUv first
  // when there is a map.
  constructor(base: THREE.BufferGeometry, material: THREE.Material, private readonly uvs: BatchUv[]) {
    this.stride = strideOf(uvs.length);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = base.index;
    for (const [name, attribute] of Object.entries(base.attributes)) if (name !== 'normal' || material.userData.normals) geometry.setAttribute(name, attribute);
    geometry.boundingSphere = new THREE.Sphere();
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    readBatch(material, uvs, this.stride);
    this.resize(16);
  }

  private resize(capacity: number): void {
    const old = this.buffer?.array;
    this.buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * this.stride), this.stride);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    if (old) this.buffer.array.set(old);
    const g = this.mesh.geometry;
    // Frees the old buffer, and the page's vertex layouts that point at it.
    if (old) g.dispose();
    for (let i = 0; i < this.stride / 4; i++) g.setAttribute(`batch${i}`, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
  }

  begin(renderOrder: number): void { this.count = 0; this.mesh.renderOrder = renderOrder; }

  add(matrix: THREE.Matrix4, color: THREE.Color, opacity: number, textures: THREE.Texture[], soft: number, bend: number): void {
    if ((this.count + 1) * this.stride > this.buffer.array.length) this.resize(this.count * 2);
    const a = this.buffer.array as Float32Array, m = matrix.elements;
    let at = this.count++ * this.stride;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) a[at++] = m[c * 4 + r];
    a[at++] = color.r; a[at++] = color.g; a[at++] = color.b; a[at++] = opacity;
    for (const t of textures) {
      const e = t.matrix.elements;
      a[at++] = e[0]; a[at++] = e[3]; a[at++] = e[6];
      a[at++] = e[1]; a[at++] = e[4]; a[at++] = e[7];
    }
    a[at++] = soft; a[at] = bend;
  }

  end(): void {
    this.mesh.visible = this.count > 0;
    this.mesh.geometry.instanceCount = this.count;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * this.stride);
    this.buffer.needsUpdate = true;
  }
}

// Turns what a particle's shader reads per draw into what it reads per instance.
function readBatch(material: THREE.Material, uvs: BatchUv[], stride: number): void {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const cell = (n: number) => `batch${(PLACE + n) >> 2}[${(PLACE + n) & 3}]`;
  const row = (n: number, layout: string) => `dot(vec3(${cell(n)}, ${cell(n + 1)}, ${cell(n + 2)}), vec3(${layout}, 1.0))`;
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    const places = uvs.map(({ name, layout }, i) => `${name} = vec2(${row(i * 6, layout)}, ${row(i * 6 + 3, layout)});`).join('\n');
    shader.vertexShader = `${Array.from({ length: stride / 4 }, (_, i) => `attribute vec4 batch${i};`).join('\n')}
flat varying vec4 vBatchColor;\nflat varying vec2 vBatchMore;\n${shader.vertexShader}`
      .replace('#include <project_vertex>', `${places}
vBatchColor = batch3; vBatchMore = vec2(${cell(uvs.length * 6)}, ${cell(uvs.length * 6 + 1)});
mat4 batchMatrix = transpose(mat4(batch0, batch1, batch2, vec4(0.0, 0.0, 0.0, 1.0)));
transformed = (batchMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>`)
      .replace('vec3 across = modelMatrix[0].xyz;', 'vec3 across = batchMatrix[0].xyz;')
      .replace('vec3 upward = modelMatrix[1].xyz;', 'vec3 upward = batchMatrix[1].xyz;')
      .replace('normalMatrix * normal)', 'transpose(inverse(mat3(modelViewMatrix * batchMatrix))) * normal)');
    shader.fragmentShader = `flat varying vec4 vBatchColor;\nflat varying vec2 vBatchMore;\n${shader.fragmentShader}`
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vBatchColor;')
      .replace('softReady * softOn', 'softReady * vBatchMore.x')
      .replace('* bendPower;', '* vBatchMore.y;');
  };
  material.customProgramCacheKey = () => `${key()}|batch`;
}

// One particle as the sorter sees it: how far off, and the circle it covers on the view plane.
export interface Seen { order: number; depth: number; x: number; y: number; reach: number; mode: number; batch: number; made: number; above: number }

// By priority, what lies on the floor under the rest (a floor's lightning covered the balls above it), then as the
// effect's file asks. By distance throughout, or by birth alone (its second core is made a frame after the lava), a
// laser's white core covered its lava; by the list of particles, a tether's dark line covered its dots.
export function inOrder(a: Seen, b: Seen, by: number): number { return a.order - b.order || a.above - b.above || (by === 2 ? b.depth - a.depth : by === 1 ? b.made - a.made : 0) || a.made - b.made; }

// Whether the particle at `i` can be drawn along with its batch, whose first member is at `from`:
// nothing it would skip past may overlap it, unless the two come out alike in either order.
export function canJoin(seen: Seen[], i: number, from: number, commutes: (a: number, b: number) => boolean): boolean {
  const p = seen[i];
  for (let j = from + 1; j < i; j++) {
    const q = seen[j];
    if (q.batch === p.batch || commutes(p.mode, q.mode)) continue;
    if (Math.hypot(p.x - q.x, p.y - q.y) < p.reach + q.reach) return false;
  }
  return true;
}
