import * as THREE from 'three';

// Action.CastType, mirroring AnoMech.Core.Native.Interfaces.CastType.
export const CastType = {
  SingleTarget: 1, Circle: 2, Cone2: 3, Rectangle2: 4, Circle2: 5, Custom: 6, GroundCircle: 7,
  Charge: 8, Donut: 10, Cross: 11, Rectangle: 12, Cone: 13,
} as const;

export type OmenShape =
  | { kind: 'circle'; radius: number }
  | { kind: 'donut'; inner: number; outer: number }
  | { kind: 'cone'; radius: number; halfAngle: number }
  | { kind: 'rect'; halfWidth: number; length: number; centered?: boolean }
  | { kind: 'cross'; halfWidth: number; length: number };

// gl_fan060_1bf → 60°: the omen file names its cone's full angle.
export function fanAngleFromPath(path?: string): number | undefined {
  const m = path?.match(/fan(\d{3})/);
  return m ? (Number(m[1]) * Math.PI) / 180 : undefined;
}

// Shape of an action's area as the sim's CharacterFind.InsideActionAoe reads it.
export function shapeForAction(castType: number, range: number, width: number, omen: string | undefined, casterRadius: number): OmenShape | null {
  const addsHitbox = castType === CastType.Circle2 || castType === CastType.Cone2 || castType === CastType.Rectangle2;
  const r = range + (addsHitbox ? casterRadius : 0);
  const halfWidth = width > 0 ? width / 2 : range;
  switch (castType) {
    case CastType.Circle: case CastType.Circle2: case CastType.GroundCircle: case CastType.Custom:
      return r > 0 ? { kind: 'circle', radius: r } : null;
    case CastType.Cone: case CastType.Cone2:
      return { kind: 'cone', radius: r, halfAngle: (fanAngleFromPath(omen) ?? Math.PI / 3) / 2 };
    case CastType.Rectangle: case CastType.Rectangle2:
      return { kind: 'rect', halfWidth, length: r };
    case CastType.Charge:
      return { kind: 'rect', halfWidth, length: r };
    case CastType.Donut:
      return { kind: 'donut', inner: donutInnerFromPath(omen, r), outer: r };
    case CastType.Cross:
      return { kind: 'cross', halfWidth, length: r };
    default:
      return null;
  }
}

// gl_sircle_7006bf: outer 70 → inner 06 tenths? The donut omens encode the ring ratio; UNVERIFIED.
function donutInnerFromPath(path: string | undefined, outer: number): number {
  const m = path?.match(/sircle_(\d{2})(\d{2})/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (a > 0 && b > 0) return (outer * b) / a;
  }
  return outer * 0.4;
}

// A world-placed omen VFX, sized by its spawn scale.
export function shapeForVfx(path: string, sx: number, sz: number): OmenShape | null {
  const p = path.toLowerCase();
  if (!p.includes('omen')) return null;
  const fan = fanAngleFromPath(p);
  if (fan !== undefined) return { kind: 'cone', radius: sz, halfAngle: fan / 2 };
  if (p.includes('sircle') || p.includes('donut')) return { kind: 'donut', inner: donutInnerFromPath(p, sx), outer: sx };
  if (p.includes('cross')) return { kind: 'cross', halfWidth: sx, length: sz };
  if (p.includes('rect') || p.includes('general02') || p.includes('line') || p.includes('box'))
    return { kind: 'rect', halfWidth: sx, length: sz };
  return { kind: 'circle', radius: Math.max(sx, sz) };
}

function shapeOutline(shape: OmenShape): THREE.Vector2[][] {
  const seg = 64;
  const ring = (r: number, a0 = 0, a1 = Math.PI * 2) => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg;
      pts.push(new THREE.Vector2(Math.sin(a) * r, Math.cos(a) * r));
    }
    return pts;
  };
  switch (shape.kind) {
    case 'circle': return [ring(shape.radius)];
    case 'donut': return [ring(shape.outer), ring(shape.inner)];
    case 'cone': {
      const pts = [new THREE.Vector2(0, 0), ...ring(shape.radius, -shape.halfAngle, shape.halfAngle), new THREE.Vector2(0, 0)];
      return [pts];
    }
    case 'rect': {
      const w = shape.halfWidth, l = shape.length;
      return [[new THREE.Vector2(-w, 0), new THREE.Vector2(-w, l), new THREE.Vector2(w, l), new THREE.Vector2(w, 0), new THREE.Vector2(-w, 0)]];
    }
    case 'cross': {
      const w = shape.halfWidth, l = shape.length;
      return [[
        new THREE.Vector2(-w, l), new THREE.Vector2(w, l), new THREE.Vector2(w, w), new THREE.Vector2(l, w),
        new THREE.Vector2(l, -w), new THREE.Vector2(w, -w), new THREE.Vector2(w, -l), new THREE.Vector2(-w, -l),
        new THREE.Vector2(-w, -w), new THREE.Vector2(-l, -w), new THREE.Vector2(-l, w), new THREE.Vector2(-w, w),
        new THREE.Vector2(-w, l),
      ]];
    }
  }
}

function shapeGeometry(shape: OmenShape): THREE.BufferGeometry {
  const [outer, ...holes] = shapeOutline(shape);
  const s = new THREE.Shape(outer);
  for (const h of holes) s.holes.push(new THREE.Path(h));
  return new THREE.ShapeGeometry(s, 48);
}

// Rim-bright fill like the game's orange telegraphs: the shader darkens toward the origin using
// distance to the outline, approximated by the local radius over the shape's extent.
const omenMaterial = (color: THREE.Color, extent: number) => new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  uniforms: { color: { value: color }, extent: { value: extent }, fade: { value: 1 } },
  vertexShader: `
    varying vec2 vLocal;
    void main() { vLocal = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform vec3 color; uniform float extent; uniform float fade;
    varying vec2 vLocal;
    void main() {
      float r = clamp(length(vLocal) / max(extent, 0.001), 0.0, 1.0);
      float a = mix(0.18, 0.5, r * r);
      gl_FragColor = vec4(color, a * fade);
    }`,
});

export function buildOmen(shape: OmenShape, color = new THREE.Color(0xff7a1a)): THREE.Group {
  const group = new THREE.Group();
  const extent = shape.kind === 'circle' ? shape.radius
    : shape.kind === 'donut' ? shape.outer
    : shape.kind === 'cone' ? shape.radius
    : shape.kind === 'rect' ? Math.hypot(shape.halfWidth, shape.length)
    : Math.hypot(shape.halfWidth, shape.length);
  const fill = new THREE.Mesh(shapeGeometry(shape), omenMaterial(color, extent));
  // ShapeGeometry lies in XY; the game's ground is XZ with local +Z forward.
  fill.rotation.x = Math.PI / 2;
  fill.renderOrder = 2;
  group.add(fill);
  for (const outline of shapeOutline(shape)) {
    const geo = new THREE.BufferGeometry().setFromPoints(outline.map((p) => new THREE.Vector3(p.x, 0.02, p.y)));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: color.clone().offsetHSL(0, 0, 0.15), transparent: true, opacity: 0.95 }));
    line.renderOrder = 3;
    group.add(line);
  }
  return group;
}

export function disposeGroup(group: THREE.Object3D): void {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose()); else mat?.dispose();
  });
}
