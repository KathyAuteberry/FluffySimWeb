import * as THREE from 'three';
import { softDepth } from './vfx';

// A point light an effect carries: the green under each meteor's circle of Death of the Heavens.
export interface Glow { at: THREE.Vector3; color: THREE.Vector3; fall: number }

const MOST = 24;
// UNVERIFIED, fitted to a recording of that one light: it multiplies what light the floor shows, as strong as its
// squared colour, and fades to nothing at 12 m by twice its attenuation's power. Its distance scale is not read.
const REACH = 12, STRENGTH = 0.4;

// One pass over the finished arena: each light would otherwise have to be known to every surface.
export class Glows {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly ats = Array.from({ length: MOST }, () => new THREE.Vector4());
  private readonly colors = Array.from({ length: MOST }, () => new THREE.Vector3());

  constructor() {
    const material = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false,
      // What is there, times one plus the light.
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor,
      uniforms: { tDepth: softDepth.texture, near: softDepth.near, far: softDepth.far, unproject: { value: new THREE.Matrix4() }, world: { value: new THREE.Matrix4() }, ats: { value: this.ats }, colors: { value: this.colors }, count: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D tDepth;
        uniform mat4 unproject, world;
        uniform vec4 ats[${MOST}];
        uniform vec3 colors[${MOST}];
        uniform int count;
        varying vec2 vUv;
        vec3 placeAt(vec2 uv) {
          vec4 p = unproject * vec4(vec3(uv, texture2D(tDepth, uv).x) * 2.0 - 1.0, 1.0);
          return (world * vec4(p.xyz / p.w, 1.0)).xyz;
        }
        void main() {
          if (texture2D(tDepth, vUv).x >= 1.0) discard;
          vec3 at = placeAt(vUv), up = normalize(cross(dFdx(at), dFdy(at))), sum = vec3(0.0);
          for (int i = 0; i < count; i++) {
            vec3 to = ats[i].xyz - at;
            float far = length(to), left = 1.0 - far / ${REACH.toFixed(1)};
            if (left > 0.0) sum += colors[i] * pow(left, 2.0 * ats[i].w) * max(0.0, dot(up, to / max(far, 1e-3)));
          }
          gl_FragColor = vec4(min(pow(1.0 + sum, vec3(1.0 / 2.2)) - 1.0, 3.0), 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1000;
  }

  show(lights: Glow[], camera: THREE.PerspectiveCamera): void {
    const u = this.mesh.material.uniforms, n = Math.min(MOST, lights.length);
    this.mesh.visible = n > 0;
    if (!n) return;
    lights.slice(0, n).forEach((l, i) => { this.ats[i].set(l.at.x, l.at.y, l.at.z, l.fall); this.colors[i].copy(l.color).multiplyScalar(STRENGTH); });
    u.count.value = n;
    u.unproject.value.copy(camera.projectionMatrixInverse);
    u.world.value.copy(camera.matrixWorld);
  }
}
