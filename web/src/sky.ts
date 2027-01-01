import * as THREE from 'three';

// How a weather lights its arena (tools/Extract/Env.cs). Colours are 0-255, with a strength after them.
export interface WeatherLook { sun: number[]; ambient: number[][]; fog: number[]; fogNear: number; fogMost: number; fogFar: number; fogOnSky: number; mist: number; skyHigh: number[]; skyLow: number[]; sky: number; veil?: number[]; filter?: number[]; around?: number[] }

// The mist's level is the height its weather gives (-400 for Dancing Mad). UNVERIFIED: that it is patchy there and only there;
// the patches' size, contrast and drift (units a second) are measured in a recording of Dancing Mad P4.
const LEVEL = 400, PATCH = 100, DRIFT = [13, 15];

// The sky behind the whole arena: the weather's picture, one column of colours from the zenith down to the
// horizon, and below the horizon its last one. Written as display values, like the fog.
export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { picture: { value: null as THREE.Texture | null }, painted: { value: 0 }, tint: { value: new THREE.Color(1, 1, 1) }, plain: { value: new THREE.Color() }, covered: { value: 0 }, haze: { value: new THREE.Color() }, hazed: { value: 0 }, below: { value: 0 }, mist: { value: new THREE.Color() }, eye: { value: new THREE.Vector3() }, drift: { value: new THREE.Vector2() } };
  private readonly pictures = new Map<string, THREE.Texture>();

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthTest: false, depthWrite: false, uniforms: this.uniforms,
      vertexShader: 'varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); }',
      fragmentShader: `uniform sampler2D picture; uniform float painted, hazed, below; uniform vec3 haze, mist, eye, tint, plain; uniform float covered; uniform vec2 drift; varying vec3 way;
float dice(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dice(i), dice(i + vec2(1, 0)), u.x), mix(dice(i + vec2(0, 1)), dice(i + vec2(1, 1)), u.x), u.y); }
void main() {
  vec3 d = normalize(way);
  float up = asin(clamp(d.y, 0.0, 1.0)) / 1.5707963;
  float under = smoothstep(0.02, -0.02, d.y);
  vec3 sky = painted * mix(vec3(1.0), tint, under) * texture2D(picture, vec2(0.5, clamp(up, 0.02, 0.98))).rgb;
  sky = mix(sky, plain, covered * (1.0 - under));
  vec3 fog = haze;
  // The mist's clouds, on a level far below the arena; towards the horizon they grow too fine to see.
  if (below > 0.0 && d.y < -0.05) {
    vec2 p = (eye.xz + d.xz * (eye.y + ${LEVEL}.0) / -d.y - drift) / ${PATCH}.0;
    float n = 0.5 * noise(p) + 0.27 * noise(p * 2.1 + 7.0) + 0.15 * noise(p * 4.3 + 19.0) + 0.08 * noise(p * 8.9 + 31.0);
    fog += mist * max(-0.9, 2.5 * (n - 0.5)) * smoothstep(-0.05, -0.25, d.y);
  }
  gl_FragColor = vec4(mix(sky, fog, max(hazed, below * smoothstep(0.0, -0.1, d.y))), 1.0);
}`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  // Call every frame.
  update(eye: THREE.Vector3, dt: number): void {
    this.uniforms.eye.value.copy(eye);
    this.uniforms.drift.value.x += DRIFT[0] * dt;
    this.uniforms.drift.value.y += DRIFT[1] * dt;
  }

  // mist: how much of the haze's colour is the mist's; tint: for what lies under the horizon; plain: one colour in place of the picture over it.
  show(url: string | null, haze: THREE.Color, mist: THREE.Color, hazed: number, below: number, tint: THREE.Color, plain: THREE.Color | null): void {
    this.uniforms.covered.value = plain ? 0.9 : 0;
    if (plain) this.uniforms.plain.value.copy(plain);
    this.uniforms.tint.value.copy(tint);
    this.uniforms.mist.value.copy(mist);
    this.uniforms.haze.value.copy(haze);
    this.uniforms.hazed.value = hazed;
    this.uniforms.below.value = below;
    this.uniforms.painted.value = url ? 1 : 0;
    if (!url) return;
    let picture = this.pictures.get(url);
    if (!picture) this.pictures.set(url, picture = new THREE.TextureLoader().load(url));
    this.uniforms.picture.value = picture;
  }
}
