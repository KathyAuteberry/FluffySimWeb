import * as THREE from 'three';
import { softDepth } from './vfx';

// What an arena shows around itself, drawn as the game's own shaders do: light shafts (lightshaft.shpk) and planes
// of fog with clouds in them (verticalfog.shpk). Both write display values.
export interface BackdropData {
  color?: number[]; shaftU?: number[]; shaftV?: number[]; shaftScroll?: number[]; shaftNear?: number[]; shaftFacing?: number[];
  cloudColor?: number[]; cloudScroll?: number[]; cloudDensity?: number[]; cloudDepth?: number[]; cloudSpread?: number[]; cloudScale?: number[];
  fogDensity?: number[]; fogFalloff?: number[];
}

// Thousandths of the seconds gone, starting over at 1: scrolls are whole numbers a thousand seconds.
const time = { value: 0 };
export function runBackdrop(dt: number): void { time.value = (time.value + dt / 1000) % 1; }

// The weather's part. strength: of a fog plane's even part and of its clouds. The haze is the arena's own.
const weather = {
  high: { value: new THREE.Color() }, low: { value: new THREE.Color() }, strength: { value: new THREE.Vector2() },
  haze: { value: new THREE.Color() }, reach: { value: new THREE.Vector2(0, 1) },
};
// UNVERIFIED: under a weather with mist (Dancing Mad's P3 to P5) their clouds come out too pale; there the sky draws its own.
const fogs = new Set<THREE.ShaderMaterial>();
// Whether the fog covers by degrees, as in the game, for which the arena's depth has to be drawn first.
const deepFog = { value: 0 };
export function fogWantsDepth(): boolean { return deepFog.value > 0 && [...fogs].some((m) => m.visible); }
export function lightBackdrop(look: { skyHigh: number[]; skyLow: number[]; veil?: number[] }, haze: THREE.Fog, planes: boolean, deep: boolean): void {
  for (const m of fogs) m.visible = planes;
  deepFog.value = deep ? 1 : 0;
  const shown = (target: THREE.Color, c: number[]) => target.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.LinearSRGBColorSpace);
  shown(weather.high.value, look.skyHigh).multiplyScalar(look.skyHigh[3]);
  shown(weather.low.value, look.skyLow).multiplyScalar(look.skyLow[3]);
  weather.haze.value.copy(haze.color);
  weather.strength.value.set(look.veil?.[0] ?? 0, look.veil?.[1] ?? 0);
  weather.reach.value.set(haze.near, haze.far);
}

const vec3 = (v?: number[]): THREE.Vector3 => new THREE.Vector3(v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0);

// first: the picture on the shaft itself; second: the one that glides over the world behind it.
// UNVERIFIED: that the scene's brightness factor, with which the game multiplies the result, is 1.
export function shaftMaterial(name: string, data: BackdropData, first: THREE.Texture, second: THREE.Texture): THREE.ShaderMaterial {
  for (const t of [first, second]) t.colorSpace = THREE.NoColorSpace;
  second.wrapS = second.wrapT = THREE.RepeatWrapping;
  const scroll = data.shaftScroll ?? [];
  return new THREE.ShaderMaterial({
    name, side: THREE.DoubleSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, forceSinglePass: true, toneMapped: false,
    uniforms: {
      first: { value: first }, second: { value: second }, time, tint: { value: vec3(data.color ?? [1, 1, 1]) }, alongU: { value: vec3(data.shaftU) }, alongV: { value: vec3(data.shaftV) },
      glide: { value: new THREE.Vector2(roundEven(scroll[0] ?? 0), roundEven(scroll[1] ?? 0)) }, near: { value: data.shaftNear?.[0] ?? 0 }, facing: { value: data.shaftFacing?.[0] ?? 1 },
    },
    vertexShader: `attribute vec4 color;
uniform vec3 alongU, alongV; uniform vec2 glide; uniform float time, near, facing;
varying vec4 at; varying float strength;
void main() {
  mat3 turn = mat3(normalize(modelMatrix[0].xyz), normalize(modelMatrix[1].xyz), normalize(modelMatrix[2].xyz));
  vec4 world = modelMatrix * vec4(position, 1.0);
  at = vec4(uv, vec2(dot(turn * alongU, world.xyz), dot(turn * alongV, world.xyz)) + glide * time);
  float straight = (viewMatrix * vec4(normalize(turn * normal), 0.0)).z;
  strength = color.a * mix(straight * straight, 1.0, facing) * clamp(near * distance(cameraPosition, modelMatrix[3].xyz) - 1.0, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
    fragmentShader: `uniform sampler2D first, second; uniform vec3 tint; varying vec4 at; varying float strength;
void main() { gl_FragColor = vec4(texture2D(first, at.xy).rgb * texture2D(second, at.zw).rgb * tint * strength, 1.0); }`,
  });
}

// In the game the fog covers a thing the more, the deeper below the plane it lies. Without the arena's depth nothing is
// half covered: the fog hides what the game covers by more than half. Below the horizon it is endless, above there is none.
export function fogMaterial(name: string, data: BackdropData, picture: THREE.Texture): THREE.ShaderMaterial {
  picture.colorSpace = THREE.NoColorSpace;
  picture.wrapS = picture.wrapT = THREE.RepeatWrapping;
  const color = data.color ?? [1, 1, 1, 1], scroll = data.cloudScroll ?? [0, 0], density = data.fogDensity?.[0] ?? 0;
  const material = new THREE.ShaderMaterial({
    name, side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true, toneMapped: false,
    uniforms: {
      deepFog, softTex: softDepth.texture, softSize: softDepth.size, softNear: softDepth.near, softFar: softDepth.far, softReady: softDepth.ready,
      picture: { value: picture }, time, ...weather, even: { value: vec3(color) }, most: { value: color[3] ?? 1 }, cloud: { value: vec3(data.cloudColor) },
      glide: { value: new THREE.Vector4(roundEven(2 * scroll[0]), roundEven(2 * scroll[1]), roundEven(scroll[0]), roundEven(scroll[1])) },
      density: { value: density }, falloff: { value: data.fogFalloff?.[0] ?? 0 },
      layers: { value: new THREE.Vector2(1 - (data.cloudSpread?.[0] ?? 0), 1 + (data.cloudSpread?.[0] ?? 0)) }, depth: { value: data.cloudDepth?.[0] ?? 0 }, scale: { value: data.cloudScale?.[0] ?? 0 },
    },
    vertexShader: `uniform vec4 glide; uniform vec2 layers; uniform float time, density, depth, scale;
varying vec4 sides; varying vec2 middle, lens; varying vec4 world;
void main() {
  world.xyz = position + modelMatrix[3].xyz;
  vec2 lean = depth / max(-sign(density) * (world.y - cameraPosition.y), 0.001) * (world.xz - cameraPosition.xz);
  vec4 there = world.xzxz + vec4(layers.x * lean, layers.y * lean);
  sides = scale * there - glide.xyxy * time;
  middle = 0.5 * scale * (there.xy + there.zw) - glide.zw * time;
  vec4 view = viewMatrix * vec4(world.xyz, 1.0);
  world.w = -view.z;
  lens = vec2(projectionMatrix[2].z, projectionMatrix[3].z);
  gl_Position = projectionMatrix * view;
  gl_Position.z = 0.999999 * gl_Position.w; // It reaches farther than the camera sees; its depth is written below.
}`,
    fragmentShader: `uniform sampler2D softTex; uniform vec2 softSize; uniform float softNear, softFar, softReady, deepFog;
uniform sampler2D picture; uniform vec3 high, low, haze, even, cloud; uniform vec2 strength, layers, reach; uniform float density, falloff, depth, most;
varying vec4 sides; varying vec2 middle, lens; varying vec4 world;
void main() {
  if (sign(density) * (cameraPosition.y - world.y) <= 0.0) discard;
  float n = texture2D(picture, middle).b;
  vec2 shape = texture2D(picture, mix(sides.zw, sides.xy, n)).rg;
  float clouds = strength.y * mix(shape.g, shape.r, n), rest = most * (1.0 - clouds) * step(1e-6, strength.x);
  vec2 lit = 1.0 / (1.0 + layers * falloff * layers * depth * abs(density));
  vec3 c = mix(low, high, mix(lit.y, lit.x, n)) * cloud;
  c = mix(c, low * even, rest / max(clouds + rest, 0.001));
  float far = smoothstep(reach.x, reach.y, world.w);
  float halfway = 0.5 * most / max(strength.x * abs(density), 1e-6);
  float reached = world.w * (1.0 + halfway / max(abs(cameraPosition.y - world.y), 0.001));
  gl_FragDepth = min(0.5 * (lens.y / reached - lens.x) + 0.5, 0.9999995);
  float covered = 1.0;
  if (deepFog * softReady > 0.5) {
    float sceneZ = softNear * softFar / (softFar - (softFar - softNear) * texture2D(softTex, gl_FragCoord.xy / softSize).x);
    float below = abs(cameraPosition.y - world.y) * (sceneZ / world.w - 1.0);
    covered = sceneZ > 0.999 * softFar ? 1.0 : clamp(0.5 * below / halfway, 0.0, 1.0);
    gl_FragDepth = min(0.5 * (lens.y / world.w - lens.x) + 0.5, 0.9999995);
  }
  gl_FragColor = vec4(mix(c, haze, far), (clouds + rest) * covered);
}`,
  });
  fogs.add(material);
  material.addEventListener('dispose', () => fogs.delete(material));
  return material;
}

function roundEven(v: number): number { const r = Math.round(v); return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r; }
