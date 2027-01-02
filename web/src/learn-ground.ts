import * as THREE from 'three';
import type { LearnState } from './types';

// Learn Mode on the ground: a ring where the strat wants the player, its time running out around it, the
// way there, the next two spots, and what to walk around. Drawn over the finished picture.
export const COLORS = { go: 0xffd140, urgent: 0xff6650, there: 0x5ce67a, next: 0x8cbfff, gaze: 0xcc8cff };
export const URGENT = 1.5;
const SAME_SPOT = 0.5;

const GROUND = /* glsl */`
  varying vec2 at;
  void main() { at = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// Thicknesses are in screen pixels, so a ring reads the same near and far, but never more than a
// small one has room for. One band alone: the time runs out on the ring itself, since a second band around it
// read as a second ring at another height. Dark under and beside the colour, for floors as bright as it is.
const RING = /* glsl */`
  const float WIDE = 8.0;
  uniform vec3 color; uniform float radius, left, strength, danger; varying vec2 at;
  float band(float r, float from, float to, float px) { return smoothstep(from - px, from, r) * (1.0 - smoothstep(to, to + px, r)); }
  void main() {
    // Not fwidth: along a slant it counts up to 1.4 pixels for one, and the ring's sides came out thinner than the rest.
    float r = length(at), px = length(vec2(dFdx(r), dFdy(r))), u = min(px, radius * 0.045), inside = 1.0 - smoothstep(radius, radius + px, r);
    vec3 c = color;
    float a;
    if (danger > 0.5) {
      float hatch = step(0.5, fract((at.x + at.y) * 0.9));
      a = band(r, radius - 2.0 * px, radius, px) * 0.85 + (r < radius ? 0.10 + 0.10 * hatch : 0.0);
    } else {
      float turn = fract(atan(at.x, -at.y) / 6.2831853 + 1.0), gone = left >= 0.0 ? step(left, turn) : 0.0;
      float ring = band(r, radius - WIDE * u, radius, px * 0.7), beside = max(r - radius, radius - WIDE * u - r) / px;
      float dark = max(inside * 0.30, 0.6 * (1.0 - smoothstep(1.5, 5.0, beside)));
      float tint = max(inside * 0.26, 0.45 * exp(-max(r - radius, 0.0) / max(6.0 * px, 0.18)) * (1.0 - inside));
      // The colour laid over the dark, and the ring over both.
      a = 1.0 - (1.0 - dark) * (1.0 - tint);
      c = color * tint / max(a, 1e-4);
      c = mix(c, color * mix(1.0, 0.38, gone), ring);
      a = mix(a, 1.0, ring);
    }
    gl_FragColor = vec4(c, clamp(a, 0.0, 1.0) * strength);
    if (gl_FragColor.a < 0.004) discard;
  }`;

const PATH_VERTEX = /* glsl */`
  attribute vec2 way; varying vec2 v;
  void main() { v = way; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// Chevrons that run along the way, or plain dashes.
const PATH = /* glsl */`
  uniform vec3 color; uniform float strength, time, dashes, total; varying vec2 v;
  void main() {
    float ends = smoothstep(0.0, 1.0, v.x) * smoothstep(0.0, 0.25, total - v.x), a;
    if (dashes > 0.5) a = step(0.5, fract(v.x * 0.8)) * step(abs(v.y), 0.16);
    else {
      float p = fract(v.x * 0.75 + abs(v.y) * 0.55 - time * 1.6);
      a = smoothstep(0.0, 0.06, p) * (1.0 - smoothstep(0.42, 0.5, p));
      a = max(a, 0.22) * (1.0 - smoothstep(0.85, 1.0, abs(v.y)));
    }
    float dark = dashes > 0.5 ? 0.0 : 0.35 * (1.0 - smoothstep(0.85, 1.0, abs(v.y))), whole = 1.0 - (1.0 - a) * (1.0 - dark);
    gl_FragColor = vec4(color * a / max(whole, 1e-4), whole * ends * strength);
    if (gl_FragColor.a < 0.004) discard;
  }`;

const flat = (vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });

class Ring {
  readonly material = flat(GROUND, RING, { color: { value: new THREE.Color() }, radius: { value: 1 }, left: { value: -1 }, strength: { value: 1 }, danger: { value: 0 } });
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), this.material);

  constructor(scene: THREE.Scene, order: number) {
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    scene.add(this.mesh);
  }

  // `left`: the share of its time still to run, or below 0 for a ring without a clock.
  show(x: number, y: number, z: number, radius: number, color: number, strength: number, left: number, danger = false): void {
    // Room around the ring for its glow, which is so many pixels wide however far it is.
    const size = radius * 1.5 + 4, p = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    if (Math.abs(p.getX(1) - size) > 1e-3) {
      for (let i = 0; i < 4; i++) p.setXYZ(i, i % 2 ? size : -size, 0, i < 2 ? -size : size);
      p.needsUpdate = true;
    }
    this.mesh.position.set(x, y + 0.05, z);
    const u = this.material.uniforms;
    paint(u.color.value as THREE.Color, color);
    [u.radius.value, u.left.value, u.strength.value, u.danger.value] = [radius, left, strength, danger ? 1 : 0];
    this.mesh.visible = true;
  }
}

class Path {
  private readonly material = flat(PATH_VERTEX, PATH, { color: { value: new THREE.Color() }, strength: { value: 1 }, time: { value: 0 }, dashes: { value: 0 }, total: { value: 1 } });
  readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);

  constructor(scene: THREE.Scene, dashes: boolean) {
    this.material.uniforms.dashes.value = dashes ? 1 : 0;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  show(points: [number, number][], y: number, half: number, color: number, strength: number, time: number): void {
    const at: number[] = [], way: number[] = [];
    let run = 0;
    for (let i = 1; i < points.length; i++) {
      const [ax, az] = points[i - 1], [bx, bz] = points[i], length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-3) continue;
      const nx = (-(bz - az) / length) * half, nz = ((bx - ax) / length) * half;
      const corner = (x: number, z: number, side: number, along: number): void => { at.push(x + nx * side, y + 0.04, z + nz * side); way.push(along, side); };
      corner(ax, az, 1, run); corner(ax, az, -1, run); corner(bx, bz, 1, run + length);
      corner(bx, bz, 1, run + length); corner(ax, az, -1, run); corner(bx, bz, -1, run + length);
      run += length;
    }
    this.mesh.visible = at.length > 0;
    if (!at.length) return;
    this.mesh.geometry.dispose();
    this.mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    this.mesh.geometry.setAttribute('way', new THREE.Float32BufferAttribute(way, 2));
    const u = this.material.uniforms;
    paint(u.color.value as THREE.Color, color);
    [u.strength.value, u.time.value, u.total.value] = [strength, time, run];
  }
}

// Written past the renderer's encoding: the value is the one shown.
const paint = (c: THREE.Color, hex: number): THREE.Color => c.setHex(hex, THREE.LinearSRGBColorSpace);

function pointer(): THREE.Mesh<THREE.ShapeGeometry, THREE.ShaderMaterial> {
  const s = new THREE.Shape([[-0.28, 0], [0.28, 0], [0.28, 1.5], [0.85, 1.5], [0, 2.7], [-0.85, 1.5], [-0.28, 1.5]].map(([x, y]) => new THREE.Vector2(x, y)));
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(s).rotateX(Math.PI / 2), flat('void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    'uniform vec3 color; void main() { gl_FragColor = vec4(color, 0.92); }', { color: { value: new THREE.Color() } }));
  mesh.renderOrder = 5;
  return mesh;
}

export class LearnGround {
  readonly scene = new THREE.Scene();
  private readonly current = new Ring(this.scene, 4);
  private readonly next = [new Ring(this.scene, 2), new Ring(this.scene, 1)];
  private readonly links = [new Path(this.scene, true), new Path(this.scene, true)];
  private readonly route = new Path(this.scene, false);
  private readonly obstacles: Ring[] = [];
  private readonly facings: ReturnType<typeof pointer>[] = [];
  // Where each facing's arrow ends, for its label.
  readonly tips: (THREE.Vector3 | null)[] = [];

  hide(): void { for (const o of this.scene.children) o.visible = false; this.tips.length = 0; this.scene.userData.standing = false; }

  update(learn: LearnState, now: number, me: { x: number; y: number; z: number }): void {
    this.hide();
    if (learn.report) return;
    const time = performance.now() / 1000, y = me.y, step = learn.current;
    learn.obstacles.forEach(([x, z, radius], i) => { (this.obstacles[i] ??= new Ring(this.scene, 0)).show(x, y, z, radius, COLORS.urgent, 0.8, -1, true); });
    const chain = [...(step ? [step] : []), ...learn.upcoming];
    for (let i = step ? 1 : 0; i < chain.length; i++) {
      const s = chain[i], n = i - (step ? 1 : 0), from = chain[i - 1], strength = n === 0 ? 0.7 : 0.45;
      // One that keeps the player where they are would only draw a second ring around the first.
      if (!from || Math.hypot(from.x! - s.x!, from.z! - s.z!) > SAME_SPOT) this.next[n].show(s.x!, y, s.z!, s.reach!, COLORS.next, strength, -1);
      if (from) this.links[n].show(edgeToEdge(from.x!, from.z!, from.reach!, s.x!, s.z!, s.reach!), y, 0.35, COLORS.next, strength, time);
    }
    if (step) {
      this.scene.userData.standing = step.reached;
      const left = step.deadline === undefined ? undefined : step.deadline - now, color = stepColor(step.reached, left);
      this.current.show(step.x!, y, step.z!, step.reach!, color, 1, left === undefined ? -1 : THREE.MathUtils.clamp(left / Math.max(0.1, step.deadline! - step.issued), 0, 1));
      const way = step.route && cutAtRing(step.route, step.x!, step.z!, step.reach!);
      if (way) this.route.show(way, y, 0.55, color, 0.85, time);
    }
    const at = step ? { x: step.x!, z: step.z! } : me, out = step ? step.reach! + 0.6 : 1;
    learn.cues.forEach((cue, i) => {
      this.tips[i] = null;
      if (!cue.facing) return;
      const [fx, fz] = cue.facing, arrow = this.facings[i] ??= pointer();
      if (!arrow.parent) this.scene.add(arrow);
      arrow.visible = true;
      arrow.position.set(at.x + fx * out, y + 0.06, at.z + fz * out);
      arrow.rotation.y = Math.atan2(fx, fz);
      paint(arrow.material.uniforms.color.value as THREE.Color, cue.right ? COLORS.there : COLORS.gaze);
      this.tips[i] = new THREE.Vector3(at.x + fx * (out + 3.1), y, at.z + fz * (out + 3.1));
    });
  }
}

export const stepColor = (reached: boolean, left: number | undefined): number => (reached ? COLORS.there : left !== undefined && left <= URGENT ? COLORS.urgent : COLORS.go);

function edgeToEdge(ax: number, az: number, ar: number, bx: number, bz: number, br: number): [number, number][] {
  const d = Math.hypot(bx - ax, bz - az);
  if (d <= ar + br) return [];
  const ux = (bx - ax) / d, uz = (bz - az) / d;
  return [[ax + ux * ar, az + uz * ar], [bx - ux * br, bz - uz * br]];
}

// The walk as far as the ring's edge.
function cutAtRing(route: [number, number][], x: number, z: number, reach: number): [number, number][] {
  const out: [number, number][] = [];
  for (const point of route) {
    if (Math.hypot(point[0] - x, point[1] - z) >= reach) { out.push(point); continue; }
    const from = out.at(-1);
    if (!from) return [];
    // Where the segment from outside crosses the ring.
    const dx = point[0] - from[0], dz = point[1] - from[1], fx = from[0] - x, fz = from[1] - z;
    const a = dx * dx + dz * dz, b = 2 * (fx * dx + fz * dz), c = fx * fx + fz * fz - reach * reach;
    const t = (-b - Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
    out.push([from[0] + dx * t, from[1] + dz * t]);
    break;
  }
  return out;
}
