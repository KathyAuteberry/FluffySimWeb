import * as THREE from 'three';

// FFXIV's two movement types (Character Configuration › Control Settings › Movement Settings):
//  - standard: character-based. W runs where the character faces, S backpedals at reduced speed
//    still facing forward, A/D turn the character (the camera turns with it), Q/E strafe sideways.
//    Holding the right mouse button turns the character to face where the camera looks.
//  - legacy: camera-based. W/A/S/D and Q/E run in that direction relative to the camera, and the
//    character turns to face where it runs. The camera never turns on its own.
// Both: drag orbits the camera, wheel zooms, both mouse buttons together run forward.
export type MovementType = 'standard' | 'legacy';

// UNVERIFIED against retail: backpedal speed as a share of run speed, and the keyboard turn rate.
const BACKPEDAL_SCALE = 0.4;
const TURN_RATE = Math.PI; // radians per second

export interface MoveInput {
  // World-space XZ direction (+X east, +Z south); length is the share of run speed.
  x: number;
  z: number;
  // The character's facing in game radians (0 = +Z), or NaN to face where it runs.
  facing: number;
}

const STORAGE_KEY = 'fsw.movement';

// The game's own camera stops at 20 m. Further out, effects built to be seen from inside the arena
// show their backs: the Oracle's dark sphere under the floor, for one.
const MAX_DISTANCE = 20;

export class Controls {
  yaw = Math.PI;      // camera sits south of the player, looking north
  pitch = 0.75;
  distance = MAX_DISTANCE;
  movementType: MovementType;
  private readonly keys = new Set<string>();
  private buttons = 0;
  private lastX = 0;
  private lastY = 0;
  private facing = NaN;

  constructor(private readonly element: HTMLElement) {
    const asked = new URLSearchParams(location.search).get('movement') ?? localStorage.getItem(STORAGE_KEY);
    this.movementType = asked === 'standard' ? 'standard' : 'legacy';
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
      if (!this.buttons) return;
      this.yaw -= (e.clientX - this.lastX) * 0.006;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - this.lastY) * 0.005, -0.2, 1.45);
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    element.addEventListener('wheel', (e) => {
      this.distance = THREE.MathUtils.clamp(this.distance * Math.exp(e.deltaY * 0.001), 3, MAX_DISTANCE);
      e.preventDefault();
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.buttons = 0; });
  }

  setMovementType(type: MovementType): void {
    this.movementType = type;
    localStorage.setItem(STORAGE_KEY, type);
  }

  private held(...codes: string[]): boolean { return codes.some((c) => this.keys.has(c)); }

  // Called once per frame with the character's current facing from the sim (NaN when there is
  // none), so turns the sim makes itself (knockbacks, forced facing) carry over.
  movement(dt: number, currentFacing: number): MoveInput {
    const forward = this.held('KeyW', 'ArrowUp') || (this.buttons & 3) === 3;
    const back = this.held('KeyS', 'ArrowDown');
    const left = this.held('KeyA', 'ArrowLeft');
    const right = this.held('KeyD', 'ArrowRight');
    const strafeLeft = this.held('KeyQ');
    const strafeRight = this.held('KeyE');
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
    if (!Number.isNaN(current) && (Number.isNaN(this.facing) || Math.abs(angleDelta(this.facing, current)) > 0.05)) this.facing = current;
    if (Number.isNaN(this.facing)) this.facing = this.yaw;
    // Right mouse button (alone or with the left) points the character where the camera looks.
    if (this.buttons & 2) this.facing = this.yaw;
    else {
      const turn = ((left ? 1 : 0) - (right ? 1 : 0)) * TURN_RATE * dt;
      this.facing += turn;
      this.yaw += turn;
    }
    const fwd = (forward ? 1 : 0) - (back && !forward ? 1 : 0);
    const side = (strafeRight ? 1 : 0) - (strafeLeft ? 1 : 0);
    if (fwd === 0 && side === 0) return { x: 0, z: 0, facing: this.facing };
    const dir = along(this.facing, fwd, side).normalize();
    // Backpedalling, straight or diagonal, is slow; strafing alone is a full-speed run.
    if (fwd < 0) dir.multiplyScalar(BACKPEDAL_SCALE);
    return { x: dir.x, z: dir.y, facing: this.facing };
  }

  apply(camera: THREE.PerspectiveCamera, target: THREE.Vector3): void {
    const back = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    const eye = target.clone().add(new THREE.Vector3(0, 1.4, 0));
    camera.position.copy(eye).addScaledVector(back, this.distance);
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

function angleDelta(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}
