import * as THREE from 'three';
import type { Keys } from './keys';
import { turned } from './walk';

// FFXIV's two movement types (Character Configuration › Control Settings › Movement Settings):
//  - standard: character-based. W runs where the character faces, S backpedals at reduced speed
//    still facing forward, A/D turn the character (the camera turns with it), Q/E strafe sideways.
//    Holding the right mouse button turns the character to face where the camera looks, and A/D
//    strafe. Moving brings the camera back behind the character, unless a mouse button or a
//    camera key holds it elsewhere.
//  - legacy: camera-based. W/A/S/D and Q/E run in that direction relative to the camera, and the
//    character turns to face where it runs. The camera never turns on its own.
// Both: drag orbits the camera, wheel zooms, both mouse buttons together run forward.
export type MovementType = 'standard' | 'legacy';

// UNVERIFIED against retail: backpedal speed as a share of run speed, and the keyboard turn rate.
const BACKPEDAL_SCALE = 0.4;
const TURN_RATE = Math.PI; // radians per second
// How fast the camera comes back behind a moving character, the share of the angle left that goes each
// second. The game does it by default too (Standard Type Camera Auto-Adjustment); its rate is UNVERIFIED.
const BEHIND_RATE = 3;
// How fast the camera keys turn it; the game's own rate is UNVERIFIED.
const CAMERA_RATE = 2.2;

const GIVEN = 30;

export interface MoveInput {
  // World-space XZ direction (+X east, +Z south); length is the share of run speed.
  x: number;
  z: number;
  // The character's facing in game radians (0 = +Z), or NaN to face where it runs.
  facing: number;
}

const STORAGE_KEY = 'fsw.movement';

// How high above the player's feet the camera looks, in metres, and how fast its keys move that. The game's
// own limits are UNVERIFIED: these go from the feet to well over the head.
const HEIGHT = 1.4, LOWEST = 0, HIGHEST = 4, HEIGHT_RATE = 1.5;
const HEIGHT_KEY = 'fsw.camera.height';

// The game's own camera stops at 20 m. Further out, effects built to be seen from inside the arena
// show their backs: the Oracle's dark sphere under the floor, for one.
const MAX_DISTANCE = 20;
// With /cammy, for whoever wants it anyway: the whole arena and some night around it, short of where the fog begins.
const CAMMY_DISTANCE = 60;

export class Controls {
  yaw = Math.PI;      // camera sits south of the player, looking north
  pitch = 0.75;
  distance = MAX_DISTANCE;
  height = HEIGHT;
  // ?cam=yawDeg,pitchDeg,distM pins the camera so two recordings (game and web) share one angle.
  readonly pinned: boolean;
  // ?pose=px,py,pz,lx,ly,lz parks the camera at that world position looking at that world point
  // (the game's free-camera pose). The angles are derived so this orbit camera frames the scene
  // exactly like the game's; the focus is that point, minus the 1.4 m eye offset apply() adds.
  readonly pinnedFocus: THREE.Vector3 | null;
  // ?up=x,y,z tilts a parked camera like the game's, whose free camera keeps the orbit camera's
  // up direction: from the arena's side that rolls the picture.
  private readonly up: THREE.Vector3 | null = null;
  movementType: MovementType;
  private farthest = MAX_DISTANCE;
  private buttons = 0;
  private lastX = 0;
  private lastY = 0;
  private facing = NaN;
  // The facings the sim was given lately: it reports them back a few frames late.
  private readonly given: number[] = [];

  constructor(private readonly element: HTMLElement, private readonly keys: Keys) {
    const params = new URLSearchParams(location.search);
    const asked = params.get('movement') ?? localStorage.getItem(STORAGE_KEY);
    this.movementType = asked === 'standard' ? 'standard' : 'legacy';
    const cam = params.get('cam');
    const pose = params.get('pose');
    this.pinned = cam !== null || pose !== null;
    this.pinnedFocus = null;
    const height = Number.parseFloat(localStorage.getItem(HEIGHT_KEY) ?? '');
    // A pinned camera frames what the game's does.
    if (!this.pinned && Number.isFinite(height)) this.height = THREE.MathUtils.clamp(height, LOWEST, HIGHEST);
    if (cam) {
      const [yaw, pitch, dist] = cam.split(',').map(Number);
      if (Number.isFinite(yaw)) this.yaw = (yaw * Math.PI) / 180;
      if (Number.isFinite(pitch)) this.pitch = THREE.MathUtils.clamp((pitch * Math.PI) / 180, -0.2, 1.45);
      if (Number.isFinite(dist)) this.distance = THREE.MathUtils.clamp(dist, 3, MAX_DISTANCE);
    }
    if (pose) {
      const [px, py, pz, lx, ly, lz] = pose.split(',').map(Number);
      if ([px, py, pz, lx, ly, lz].every(Number.isFinite)) {
        const back = new THREE.Vector3(px - lx, py - ly, pz - lz);
        const dist = back.length();
        if (dist > 1e-3) {
          // apply() puts the eye at target + (0, 1.4, 0) and the camera at eye + back * distance,
          // with back = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)). Solving that for
          // camera = pose position and target = pose look-at gives these angles. The comfort
          // clamps above are deliberately skipped: framing parity outranks the 3–20 m range.
          back.divideScalar(dist);
          this.pitch = Math.asin(THREE.MathUtils.clamp(back.y, -1, 1));
          this.yaw = Math.atan2(-back.x, -back.z);
          this.distance = dist;
          this.pinnedFocus = new THREE.Vector3(lx, ly, lz).add(new THREE.Vector3(0, -1.4, 0));
        }
      }
    }
    const up = params.get('up')?.split(',').map(Number);
    if (up?.length === 3 && up.every(Number.isFinite)) this.up = new THREE.Vector3(...(up as [number, number, number])).normalize();
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    element.addEventListener('pointerdown', (e) => {
      this.buttons = e.buttons; this.lastX = e.clientX; this.lastY = e.clientY;
      element.setPointerCapture(e.pointerId);
    });
    element.addEventListener('pointerup', (e) => {
      this.buttons = e.buttons;
      if (this.buttons === 0) element.releasePointerCapture(e.pointerId);
    });
    element.addEventListener('pointermove', (e) => {
      this.buttons = e.buttons;
      if (!this.buttons || this.pinned) return;
      this.yaw -= (e.clientX - this.lastX) * 0.006;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - this.lastY) * 0.005, -0.2, 1.45);
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    element.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.pinned) return;
      this.distance = THREE.MathUtils.clamp(this.distance * Math.exp(e.deltaY * 0.001), 3, this.farthest);
    }, { passive: false });
    window.addEventListener('blur', () => { this.buttons = 0; });
  }

  setMovementType(type: MovementType): void {
    this.movementType = type;
    localStorage.setItem(STORAGE_KEY, type);
  }

  private turnCamera(dt: number): void {
    if (this.pinned) return;
    const axis = (less: string, more: string): number => (this.keys.held(more) ? 1 : 0) - (this.keys.held(less) ? 1 : 0);
    this.yaw += axis('camera.right', 'camera.left') * CAMERA_RATE * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + axis('camera.up', 'camera.down') * CAMERA_RATE * 0.5 * dt, -0.2, 1.45);
    const raise = axis('camera.lower', 'camera.raise');
    if (raise) this.raise(raise * HEIGHT_RATE * dt);
    this.distance = THREE.MathUtils.clamp(this.distance * Math.exp(axis('camera.in', 'camera.out') * 1.5 * dt), 3, this.farthest);
  }

  // Called once per frame with the character's current facing from the sim (NaN when there is
  // none), so turns the sim makes itself (knockbacks, forced facing) carry over.
  movement(dt: number, currentFacing: number): MoveInput {
    this.turnCamera(dt);
    const forward = this.keys.held('move.forward') || (this.buttons & 3) === 3;
    const back = this.keys.held('move.back');
    const left = this.keys.held('move.left');
    const right = this.keys.held('move.right');
    const strafeLeft = this.keys.held('strafe.left');
    const strafeRight = this.keys.held('strafe.right');
    return this.movementType === 'legacy'
      ? this.legacy(forward, back, left || strafeLeft, right || strafeRight)
      : this.standard(dt, currentFacing, forward, back, left, right, strafeLeft, strafeRight);
  }

  private legacy(forward: boolean, back: boolean, left: boolean, right: boolean): MoveInput {
    const fwd = (forward ? 1 : 0) - (back ? 1 : 0);
    const side = (right ? 1 : 0) - (left ? 1 : 0);
    if (fwd === 0 && side === 0) return { x: 0, z: 0, facing: NaN };
    const dir = along(this.yaw, fwd, side).normalize();
    return { x: dir.x, z: dir.y, facing: NaN };
  }

  private standard(dt: number, current: number, forward: boolean, back: boolean, left: boolean, right: boolean,
    strafeLeft: boolean, strafeRight: boolean): MoveInput {
    // Taken over only when the sim turned the character itself. Its answer to an earlier turn undid the newer
    // one, and a turn by key went back and forth.
    if (!Number.isNaN(current) && (Number.isNaN(this.facing) || ![this.facing, ...this.given].some((f) => Math.abs(turned(f, current)) < 0.01))) this.facing = current;
    if (Number.isNaN(this.facing)) this.facing = this.yaw;
    // Right mouse button (alone or with the left) points the character where the camera looks.
    const steered = (this.buttons & 2) !== 0;
    if (steered) this.facing = this.yaw;
    else {
      const turn = ((left ? 1 : 0) - (right ? 1 : 0)) * TURN_RATE * dt;
      this.facing += turn;
      this.yaw += turn;
    }
    this.given.unshift(this.facing);
    this.given.length = Math.min(this.given.length, GIVEN);
    const fwd = (forward ? 1 : 0) - (back && !forward ? 1 : 0);
    const side = (strafeRight || (steered && right) ? 1 : 0) - (strafeLeft || (steered && left) ? 1 : 0);
    if (fwd === 0 && side === 0) return { x: 0, z: 0, facing: this.facing };
    if (!this.pinned && !this.buttons && !this.keys.held('camera.left') && !this.keys.held('camera.right'))
      this.yaw += turned(this.yaw, this.facing) * (1 - Math.exp(-BEHIND_RATE * dt));
    const dir = along(this.facing, fwd, side).normalize();
    // Backpedalling, straight or diagonal, is slow; strafing alone is a full-speed run.
    if (fwd < 0) dir.multiplyScalar(BACKPEDAL_SCALE);
    return { x: dir.x, z: dir.y, facing: this.facing };
  }

  get cammy(): boolean { return this.farthest > MAX_DISTANCE; }
  set cammy(on: boolean) {
    this.farthest = on ? CAMMY_DISTANCE : MAX_DISTANCE;
    if (!this.pinned) this.distance = Math.min(this.distance, this.farthest);
  }

  private raise(by: number): void {
    const height = THREE.MathUtils.clamp(this.height + by, LOWEST, HIGHEST);
    if (height === this.height) return;
    this.height = height;
    localStorage.setItem(HEIGHT_KEY, height.toFixed(2));
  }

  apply(camera: THREE.PerspectiveCamera, target: THREE.Vector3): void {
    const back = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    const eye = target.clone().add(new THREE.Vector3(0, this.height, 0));
    camera.position.copy(eye).addScaledVector(back, this.distance);
    if (this.up) camera.up.copy(this.up);
    camera.lookAt(eye);
  }
}

// A heading's forward is (sin h, cos h) on the ground; its right is that turned clockwise seen
// from above.
function along(heading: number, fwd: number, side: number): THREE.Vector2 {
  const f = new THREE.Vector2(Math.sin(heading), Math.cos(heading));
  const r = new THREE.Vector2(-f.y, f.x);
  return f.multiplyScalar(fwd).add(r.multiplyScalar(side));
}
