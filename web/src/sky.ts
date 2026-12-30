import * as THREE from 'three';

// How a weather lights its arena (tools/Extract/Env.cs). Colours are 0-255, with a strength after them.
export interface WeatherLook { sun: number[]; ambient: number[][]; fog: number[]; fogNear: number; fogMost: number; fogFar: number; fogOnSky: number; mist: number; skyHigh: number[]; skyLow: number[]; sky: number; veil?: number[]; filter?: number[] }

// The sky behind the whole arena: the weather's picture, one column of colours from the zenith down to the
// horizon, and below the horizon its last one. Written as display values, like the fog.
export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { picture: { value: null as THREE.Texture | null }, painted: { value: 0 }, haze: { value: new THREE.Color() }, hazed: { value: 0 }, below: { value: 0 } };
  private readonly pictures = new Map<string, THREE.Texture>();

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthTest: false, depthWrite: false, uniforms: this.uniforms,
      vertexShader: 'varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); }',
      fragmentShader: `uniform sampler2D picture; uniform float painted, hazed, below; uniform vec3 haze; varying vec3 way;
void main() {
  vec3 d = normalize(way);
  float up = asin(clamp(d.y, 0.0, 1.0)) / 1.5707963;
  vec3 sky = painted * texture2D(picture, vec2(0.5, clamp(up, 0.02, 0.98))).rgb;
  gl_FragColor = vec4(mix(sky, haze, max(hazed, below * smoothstep(0.0, -0.1, d.y))), 1.0);
}`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  show(url: string | null, haze: THREE.Color, hazed: number, below: number): void {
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
