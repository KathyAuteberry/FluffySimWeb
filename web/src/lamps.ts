import * as THREE from 'three';

// The point lights of a territory's layout. There are hundreds, far too many to light every pixel by, and they stand
// still: what they give is worked out once for a grid of points around the arena, and every surface looks it up there.
export interface Lamp { position: number[]; color: number[]; intensity: number; attenuation: number }

const CELL = 3, ACROSS = 62, HIGH = 52, BELOW = 102;
// UNVERIFIED, by eye against a recording of Futures Rewritten P1: how far a lamp reaches and how strong it is. The
// attenuation is taken as the power it fades by towards that distance.
const REACH = 15, STRENGTH = 0.12;

const dark = (): THREE.Data3DTexture => { const t = new THREE.Data3DTexture(new Uint16Array(4), 1, 1, 1); t.type = THREE.HalfFloatType; t.needsUpdate = true; return t; };
const uniforms = { lampMap: { value: dark() }, lampFrom: { value: new THREE.Vector3() }, lampPer: { value: new THREE.Vector3(1, 1, 1) } };

let lit: Lamp[] = [];
export function lightByLamps(lamps: Lamp[], centre: THREE.Vector3): void {
  if (lamps.length === lit.length && lamps.every((l, i) => l === lit[i])) return;
  lit = lamps;
  uniforms.lampMap.value.dispose();
  if (!lamps.length) { uniforms.lampMap.value = dark(); return; }
  const from = new THREE.Vector3(centre.x - ACROSS * CELL / 2, centre.y - BELOW, centre.z - ACROSS * CELL / 2), sum = new Float32Array(ACROSS * HIGH * ACROSS * 3), reach = Math.ceil(REACH / CELL);
  for (const { position: p, color, intensity, attenuation } of lamps) {
    const at = [p[0] - from.x, p[1] - from.y, p[2] - from.z].map((v) => v / CELL - 0.5), near = at.map(Math.round), c = color.map((v) => (v / 255) ** 2 * intensity * STRENGTH);
    // The outermost cells stay dark: beyond the grid a surface takes the nearest one's light.
    const range = (i: number, size: number) => [Math.max(1, near[i] - reach), Math.min(size - 2, near[i] + reach)];
    const [x0, x1] = range(0, ACROSS), [y0, y1] = range(1, HIGH), [z0, z1] = range(2, ACROSS);
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const left = 1 - Math.hypot(x - at[0], y - at[1], z - at[2]) * CELL / REACH;
      if (left <= 0) continue;
      const share = left ** attenuation, k = (x + ACROSS * (y + HIGH * z)) * 3;
      sum[k] += c[0] * share; sum[k + 1] += c[1] * share; sum[k + 2] += c[2] * share;
    }
  }
  const cells = new Uint16Array(ACROSS * HIGH * ACROSS * 4);
  for (let i = 0; i < sum.length / 3; i++) for (let c = 0; c < 3; c++) if (sum[i * 3 + c]) cells[i * 4 + c] = THREE.DataUtils.toHalfFloat(sum[i * 3 + c]);
  const map = new THREE.Data3DTexture(cells, ACROSS, HIGH, ACROSS);
  map.type = THREE.HalfFloatType;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  uniforms.lampMap.value = map;
  uniforms.lampFrom.value.copy(from);
  uniforms.lampPer.value.set(1 / (ACROSS * CELL), 1 / (HIGH * CELL), 1 / (ACROSS * CELL));
}

export function takeLamps(material: THREE.MeshStandardMaterial): void {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `varying vec3 vLampAt;\n${shader.vertexShader}`.replace('#include <project_vertex>', '#include <project_vertex>\nvLampAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = `uniform highp sampler3D lampMap;\nuniform vec3 lampFrom, lampPer;\nvarying vec3 vLampAt;\n${shader.fragmentShader}`
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse += texture(lampMap, (vLampAt - lampFrom) * lampPer).rgb * diffuseColor.rgb;');
  };
  material.customProgramCacheKey = () => `${key}|lamps`;
}
